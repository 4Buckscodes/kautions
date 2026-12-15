// Framework-agnostic HTTP API (Web Request -> Response). Mounted by Next.js at /v1/* and called
// directly by the test-suite.
import { and, eq } from "drizzle-orm";
import { claims, escrows, ledgerEntries, transactions, verticalProfiles } from "../db/schema";
import { getDb } from "../db/client";
import { AppError, ForbiddenError, InvalidStateTransitionError, NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import { ProfileRegistry } from "../profiles/registry";
import { cancelEscrow, createEscrow, recordInspection } from "../escrow/service";
import { createSubject, updateSubject } from "../escrow/subject";
import { fundEscrow, startCheckout } from "../payments/collections";
import { handleProviderWebhook, redispatchPayout } from "../payments/events";
import { WebhookSignatureError } from "../adapters/payment";
import { setRetentionHold } from "../retention/hold";
import { fileClaim, respondToClaim } from "../claims/service";
import { revokeSmsClaimToken, verifySmsClaimToken } from "../claims/sms-tokens";
import { changePartyInvitations, readPartyLinks, requirePartyInvitation, type PartyRole } from "../escrow/invitations";
import { adjudicateDispute } from "../disputes/service";
import { getEscrowGraph, listOpsEscrows, serializeEscrow } from "../escrow/queries";
import { assertEscrowAccess, type Actor } from "../escrow/state-machine";
import { evidenceService } from "../evidence/service";
import { runAllSweeps } from "../timers/sweeps";
import { flushOutbox } from "../outbox/outbox";
import { maybeRunSweeps } from "../timers/opportunistic";
import { envFlag, requestOrigin } from "../util/config";
import { sha256Hex } from "../util/crypto";
import { log } from "../util/log";
import { authenticateApiKey, authenticateParty, type Principal } from "./auth";
import { abandonIdempotent, beginIdempotent, completeIdempotent, readIdempotencyKey } from "./idempotency";

type Auth = "tenant" | "ops" | "tenant_or_ops" | "party" | "none" | "webhook";
type Ctx = { req: Request; params: Record<string, string>; principal: Principal | null; body: unknown; form: FormData | null; idemKey: string | null; url: URL; raw: Uint8Array | null };
type Result = { status: number; body: unknown };
type Route = { method: "GET" | "POST" | "PATCH"; pattern: RegExp; keys: string[]; auth: Auth; handler: (ctx: Ctx) => Promise<Result>; claimAction?: "respond" | "evidence" };

const routes: Route[] = [];
function route(method: Route["method"], path: string, auth: Auth, handler: Route["handler"], claimAction?: Route["claimAction"]) {
  const keys: string[] = [];
  const pattern = new RegExp("^" + path.replace(/:([a-zA-Z_]+)/g, (_, k: string) => (keys.push(k), "([^/]+)")) + "/?$");
  routes.push({ method, pattern, keys, auth, handler, claimAction });
}

const actorOf = (p: Principal | null): Actor => {
  if (!p) throw new ForbiddenError("Not authenticated");
  if (p.kind === "tenant") return { kind: "tenant", tenantId: p.tenantId };
  if (p.kind === "party") return { kind: "party", escrowId: p.escrowId, userId: p.userId, claimToken: p.claimToken, invitationToken: p.invitationToken };
  return { kind: "ops" };
};
const tenantActor = (p: Principal | null) => {
  if (p?.kind !== "tenant") throw new ForbiddenError("Tenant API key required");
  return { kind: "tenant" as const, tenantId: p.tenantId };
};

async function collectionLedger(escrowId: string) {
  return getDb()
    .select({ account: ledgerEntries.accountCode, direction: ledgerEntries.direction, amount_kobo: ledgerEntries.amountKobo })
    .from(ledgerEntries)
    .innerJoin(transactions, eq(transactions.id, ledgerEntries.transactionId))
    .where(and(eq(transactions.escrowId, escrowId), eq(transactions.txType, "COLLECTION")));
}

// ---------------------------------------------------------------- health / profiles
route("GET", "/v1/health", "none", async () => {
  // Proves the database is reachable and migrated, without exposing any data.
  const started = Date.now();
  const rows = await getDb().select({ id: verticalProfiles.profileId }).from(verticalProfiles).limit(1);
  return { status: 200, body: { ok: true, database: rows.length ? "ready" : "empty", db_ms: Date.now() - started } };
});

route("GET", "/v1/profiles/:profileId/:version", "tenant_or_ops", async ({ params }) => ({
  status: 200,
  body: await ProfileRegistry.load(params.profileId!, params.version!),
}));

// ---------------------------------------------------------------- tenant integrator surface
route("POST", "/v1/subjects", "tenant", async ({ principal, body }) => ({
  status: 201, body: { subject: await createSubject(tenantActor(principal), body) },
}));

route("PATCH", "/v1/subjects/:id", "tenant", async ({ principal, params, body }) => ({
  status: 200, body: { subject: await updateSubject(tenantActor(principal), params.id!, body) },
}));

route("POST", "/v1/escrows", "tenant", async ({ req, principal, body }) => {
  const r = await createEscrow(tenantActor(principal), body);
  return { status: 201, body: { escrow: serializeEscrow(r.escrow), fee: r.fee, links: (await readPartyLinks(tenantActor(principal), r.escrow.id, requestOrigin(req))).links } };
});

route("GET", "/v1/escrows/:id", "tenant_or_ops", async ({ req, principal, params }) => ({
  status: 200,
  body: await getEscrowGraph(actorOf(principal), params.id!, undefined, requestOrigin(req)),
}));

const trustedActor = (principal: Principal | null): Extract<Actor, { kind: "tenant" | "ops" }> => {
  if (principal?.kind === "tenant") return { kind: "tenant", tenantId: principal.tenantId };
  if (principal?.kind === "ops") return { kind: "ops" };
  throw new ForbiddenError("Tenant or operator API key required");
};
const invitationOptions = (body: unknown, pathParty?: string): { party?: PartyRole; ttlDays?: number } => {
  const options = (body ?? {}) as Record<string, unknown>;
  if (typeof options !== "object" || Array.isArray(options) || Object.keys(options).some((k) => k !== "party" && k !== "ttl_days")) throw new ValidationError("party and ttl_days are the only invitation options");
  const party = pathParty ?? options.party;
  if (pathParty && options.party !== undefined && options.party !== pathParty) throw new ValidationError("party does not match the URL");
  if (party !== undefined && party !== "payer" && party !== "holder" && party !== "both") throw new ValidationError("party must be payer, holder or both");
  const ttlDays = options.ttl_days;
  if (ttlDays !== undefined && (typeof ttlDays !== "number" || !Number.isInteger(ttlDays) || ttlDays < 1 || ttlDays > 365)) throw new ValidationError("ttl_days must be a whole number from 1 to 365");
  return { party: party === "both" ? undefined : party as PartyRole | undefined, ttlDays: ttlDays as number | undefined };
};

const invitationRead = async ({ req, principal, params }: Ctx): Promise<Result> => ({
  status: 200, body: await readPartyLinks(trustedActor(principal), params.id!, requestOrigin(req)),
});
route("GET", "/v1/escrows/:id/party-links", "tenant_or_ops", invitationRead);
route("GET", "/v1/escrows/:id/party-invitations", "tenant_or_ops", invitationRead);
route("GET", "/v1/ops/escrows/:id/party-links", "ops", invitationRead);
for (const action of ["revoke", "rotate"] as const) {
  const handler = async ({ req, principal, params, body }: Ctx): Promise<Result> => {
    const options = invitationOptions(body, params.party);
    if (action === "revoke" && options.ttlDays !== undefined) throw new ValidationError("ttl_days only applies to rotation");
    return { status: 200, body: await changePartyInvitations(trustedActor(principal), params.id!, action, options.party, options.ttlDays, requestOrigin(req)) };
  };
  for (const base of ["/v1/escrows/:id/party-links", "/v1/escrows/:id/party-invitations"]) {
    route("POST", `${base}/${action}`, "tenant_or_ops", handler);
    route("POST", `${base}/:party/${action}`, "tenant_or_ops", handler);
  }
  route("POST", `/v1/escrows/:id/${action}-party-link`, "tenant_or_ops", handler);
  route("POST", `/v1/escrows/:id/${action}-party-links`, "tenant_or_ops", handler);
  route("POST", `/v1/ops/escrows/:id/party-links/${action}`, "ops", handler);
  route("POST", `/v1/ops/escrows/:id/party-links/:party/${action}`, "ops", handler);
}

route("POST", "/v1/escrows/:id/fund", "tenant", async ({ principal, params, body, idemKey }) => {
  const r = await fundEscrow(actorOf(principal), params.id!, body, idemKey!);
  if (r.kind === "pending") {
    // The provider will confirm asynchronously (webhook); escrow.funded fires when it does.
    return { status: 202, body: { escrow: serializeEscrow(r.escrow), transaction_id: r.transaction_id, payment_status: "PENDING" } };
  }
  return { status: 200, body: { escrow: serializeEscrow(r.escrow), transaction_id: r.transaction_id, payment_status: "SUCCESS", ledger: await collectionLedger(r.escrow.id) } };
});

route("POST", "/v1/escrows/:id/checkout", "tenant", async ({ req, principal, params, body, idemKey }) => ({
  status: 201,
  body: await startCheckout(actorOf(principal), params.id!, body, idemKey!, requestOrigin(req)),
}));

route("POST", "/v1/escrows/:id/cancel", "tenant", async ({ principal, params }) => ({
  status: 200,
  body: { escrow: serializeEscrow(await cancelEscrow(actorOf(principal), params.id!)) },
}));

async function uploadFromForm(actor: Actor, escrowId: string, form: FormData | null, uploaderFallback?: string, payerOnly = false) {
  if (!form) throw new ValidationError("multipart/form-data body required");
  const file = form.get("file");
  if (!(file instanceof Blob)) throw new ValidationError("file field is required");
  const [escrow] = /^[0-9a-f-]{36}$/i.test(escrowId) ? await getDb().select().from(escrows).where(eq(escrows.id, escrowId)) : [];
  if (!escrow) throw new NotFoundError("Escrow");
  assertEscrowAccess(actor, escrow);
  if (payerOnly && uploaderFallback !== escrow.payerId) throw new ForbiddenError("Only the deposit payer can upload counter evidence");
  const capturedRaw = form.get("captured_at");
  const fileBuffer = new Uint8Array(await file.arrayBuffer());
  if (actor.kind === "party" && actor.invitationToken) await requirePartyInvitation(escrowId, actor.invitationToken);
  if (actor.kind === "party" && actor.claimToken && !await verifySmsClaimToken(actor.claimToken, { escrowId })) throw new UnauthorizedError("Invalid or expired claim link token");
  const item = await evidenceService.uploadEvidence({
    escrowId,
    slotKey: String(form.get("slot_key") ?? ""),
    fileBuffer,
    clientDeclaredHash: String(form.get("sha256") ?? ""),
    uploaderId: uploaderFallback ?? String(form.get("uploader_id") ?? ""),
    capturedAt: capturedRaw ? new Date(String(capturedRaw)) : undefined,
    contentType: file.type,
    evidenceId: form.get("evidence_id") ? String(form.get("evidence_id")) : undefined,
  });
  return {
    status: 201,
    body: { evidence: { id: item.id, escrow_id: item.escrowId, slot_key: item.slotKey, sha256: item.sha256Hash, byte_size: item.byteSize, captured_at: item.capturedAt, media_url: item.mediaUrl } },
  };
}

route("POST", "/v1/escrows/:id/evidence", "tenant", async ({ principal, params, form }) => uploadFromForm(actorOf(principal), params.id!, form));

route("POST", "/v1/escrows/:id/check-in", "tenant", async ({ principal, params, body }) => {
  const r = await recordInspection(actorOf(principal), params.id!, "CHECK_IN", body);
  return { status: 200, body: { escrow: serializeEscrow(r.escrow), inspection_id: r.inspection.id } };
});

route("POST", "/v1/escrows/:id/check-out", "tenant", async ({ principal, params, body }) => {
  const r = await recordInspection(actorOf(principal), params.id!, "CHECK_OUT", body);
  return { status: 200, body: { escrow: serializeEscrow(r.escrow), inspection_id: r.inspection.id } };
});

route("POST", "/v1/escrows/:id/claims", "tenant", async ({ principal, params, body }) => {
  const r = await fileClaim(actorOf(principal), params.id!, body);
  return { status: 201, body: { claim: r.claim, escrow: serializeEscrow(r.escrow), partial_release: r.partial_release, quote_outstanding: r.quote_outstanding, claim_sms_link: r.sms_link } };
});

const revokeClaimLink = async (principal: Principal | null, claimId: string) => {
  if (principal?.kind !== "tenant" && principal?.kind !== "ops") throw new ForbiddenError("Tenant or operator API key required");
  return { status: 200, body: await revokeSmsClaimToken(principal.kind === "tenant" ? { kind: "tenant", tenantId: principal.tenantId } : { kind: "ops" }, claimId) };
};
route("POST", "/v1/claims/:id/revoke-sms-link", "tenant_or_ops", async ({ principal, params }) => revokeClaimLink(principal, params.id!));
route("POST", "/v1/ops/claims/:id/revoke-sms-link", "ops", async ({ principal, params }) => revokeClaimLink(principal, params.id!));

route("POST", "/v1/claims/:id/respond", "tenant", async ({ principal, params, body }) => {
  const r = await respondToClaim(actorOf(principal), params.id!, body);
  return { status: 200, body: { claim: r.claim, escrow: serializeEscrow(r.escrow), dispute: r.dispute } };
});

// ---------------------------------------------------------------- Kautions operator surface
route("POST", "/v1/disputes/:id/adjudicate", "ops", async ({ params, body }) => {
  const r = await adjudicateDispute(params.id!, body);
  return { status: 200, body: { dispute: r.dispute, escrow: serializeEscrow(r.escrow), transaction_ids: r.transaction_ids } };
});

route("GET", "/v1/ops/escrows", "ops", async ({ url }) => ({
  status: 200,
  body: {
    items: await listOpsEscrows({
      profileId: url.searchParams.get("profile_id") ?? undefined,
      state: url.searchParams.get("state") ?? undefined,
      limit: url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : undefined,
    }),
  },
}));

route("POST", "/v1/ops/sweeps", "ops", async () => ({ status: 200, body: await runAllSweeps() }));

route("POST", "/v1/ops/transactions/:id/redispatch", "ops", async ({ params, body }) => ({
  status: 200,
  body: { transaction: await redispatchPayout(params.id!, ((body as { operator_id?: string } | undefined)?.operator_id) ?? null) },
}));

route("POST", "/v1/ops/escrows/:id/retention-hold", "ops", async ({ params, body }) => ({
  status: 200,
  body: { escrow: serializeEscrow(await setRetentionHold(params.id!, body)) },
}));

// ---------------------------------------------------------------- payment provider webhooks (signed by the provider)
route("POST", "/v1/webhooks/psp", "webhook", async ({ req, raw }) => {
  try {
    return { status: 200, body: await handleProviderWebhook(req.headers, raw!) };
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 401, body: { error: { code: "InvalidSignature", message: err.message } } };
    throw err;
  }
});

// ---------------------------------------------------------------- party (PWA) surface: X-Party-Token
route("GET", "/v1/party/escrows/:id", "party", async ({ principal, params }) => ({
  status: 200,
  body: await getEscrowGraph(actorOf(principal), params.id!),
}));

route("POST", "/v1/party/escrows/:id/checkout", "party", async ({ req, principal, params, body, idemKey }) => {
  const p = principal as { userId: string; escrowId: string };
  const [e] = await getDb().select({ payerId: escrows.payerId }).from(escrows).where(eq(escrows.id, p.escrowId));
  if (e?.payerId !== p.userId) throw new ForbiddenError("Only the deposit payer can pay");
  return { status: 201, body: await startCheckout(actorOf(principal), params.id!, body, idemKey!, requestOrigin(req)) };
});

route("POST", "/v1/party/escrows/:id/evidence", "party", async ({ principal, params, form }) =>
  uploadFromForm(actorOf(principal), params.id!, form, (principal as { userId: string }).userId),
);

route("POST", "/v1/party/escrows/:id/check-in", "party", async ({ principal, params, body }) => {
  const r = await recordInspection(actorOf(principal), params.id!, "CHECK_IN", { ...(body as object), recorded_by: (principal as { userId: string }).userId });
  return { status: 200, body: { escrow: serializeEscrow(r.escrow), inspection_id: r.inspection.id } };
});

route("POST", "/v1/party/escrows/:id/check-out", "party", async ({ principal, params, body }) => {
  const r = await recordInspection(actorOf(principal), params.id!, "CHECK_OUT", { ...(body as object), recorded_by: (principal as { userId: string }).userId });
  return { status: 200, body: { escrow: serializeEscrow(r.escrow), inspection_id: r.inspection.id } };
});

route("POST", "/v1/party/escrows/:id/claims", "party", async ({ principal, params, body }) => {
  const r = await fileClaim(actorOf(principal), params.id!, { ...(body as object), filer_id: (principal as { userId: string }).userId });
  return { status: 201, body: { claim: r.claim, escrow: serializeEscrow(r.escrow), partial_release: r.partial_release } };
});

route("POST", "/v1/party/escrows/:id/claims/:claimId/evidence", "party", async ({ principal, params, form }) => {
  if (form?.get("slot_key") !== "counter_evidence") throw new ValidationError("Only counter_evidence may be uploaded for a claim response");
  const claimId = params.claimId!;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claimId)) throw new NotFoundError("Claim");
  const [claim] = await getDb().select({ escrowId: claims.escrowId, state: claims.state }).from(claims).where(eq(claims.id, claimId));
  if (!claim || claim.escrowId !== params.id) throw new NotFoundError("Claim");
  if (claim.state !== "FILED") throw new InvalidStateTransitionError(`Claim is ${claim.state}`);
  return uploadFromForm(actorOf(principal), params.id!, form, (principal as { userId: string }).userId, true);
}, "evidence");

route("POST", "/v1/party/escrows/:id/claims/:claimId/respond", "party", async ({ principal, params, body }) => {
  const r = await respondToClaim(actorOf(principal), params.claimId!, body);
  return { status: 200, body: { claim: r.claim, escrow: serializeEscrow(r.escrow), dispute: r.dispute } };
}, "respond");

// ---------------------------------------------------------------- dispatcher
const PASSTHROUGH_KEYS = new Set(["payloadJson", "payload", "configJson", "custom_fields", "attributes", "data", "lexicon", "accounts", "responseBody"]);
/** Drizzle rows are camelCase; the public API is snake_case. Opaque JSON blobs are left untouched. */
export function toSnake(v: unknown): unknown {
  if (v instanceof Date || v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(toSnake);
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>).map(([k, val]) => [
      k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`),
      PASSTHROUGH_KEYS.has(k) ? val : toSnake(val),
    ]),
  );
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(toSnake(body)), { status, headers: { "content-type": "application/json", "cache-control": "private, no-store", ...headers } });

const INVITATION_RESTORE = "__restore_party_links";
function forIdempotency(body: unknown): unknown {
  if (!body || typeof body !== "object" || !("links" in body)) return body;
  const value = body as Record<string, unknown>;
  const links = value.links as Record<string, unknown> | undefined;
  if (!links || !("payer_link" in links) || !("holder_link" in links)) return body;
  const { links: _, ...rest } = value;
  return { ...rest, [INVITATION_RESTORE]: true };
}
async function fromIdempotency(body: unknown, principal: Principal | null, req: Request): Promise<unknown> {
  if (!body || typeof body !== "object" || !(INVITATION_RESTORE in body)) return body;
  const value = body as Record<string, unknown>;
  const { [INVITATION_RESTORE]: _, ...rest } = value;
  const escrowId = (value.escrow_id ?? (value.escrow as { id?: string } | undefined)?.id) as string | undefined;
  if (!escrowId) return rest;
  return { ...rest, links: (await readPartyLinks(trustedActor(principal), escrowId, requestOrigin(req))).links };
}

function errorBody(err: AppError) {
  return { error: { code: err.code, message: err.message, details: err.details } };
}

/** Runs work after the response is sent. Next.js passes `after`; elsewhere it falls back to setImmediate. */
export type Defer = (task: () => Promise<unknown>) => void;
const defaultDefer: Defer = (task) => setImmediate(() => void task());

function backgroundWork(defer: Defer) {
  if (!envFlag("OUTBOX_INLINE_FLUSH", true)) return;
  defer(async () => {
    try {
      await flushOutbox();
      await maybeRunSweeps();
    } catch (e) {
      log.error("background.failed", { error: (e as Error).message });
    }
  });
}

export async function handleApiRequest(req: Request, opts: { defer?: Defer } = {}): Promise<Response> {
  const defer = opts.defer ?? defaultDefer;
  const url = new URL(req.url);
  const method = req.method.toUpperCase();
  let matched: Route | undefined;
  let params: Record<string, string> = {};
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.pattern.exec(url.pathname);
    if (m) {
      matched = r;
      params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1]!)]));
      break;
    }
  }
  if (!matched) {
    const pathExists = routes.some((r) => r.pattern.test(url.pathname));
    return json(pathExists ? 405 : 404, { error: { code: pathExists ? "MethodNotAllowed" : "NotFound", message: `${method} ${url.pathname}` } });
  }

  let principal: Principal | null = null;
  let idem: { scope: string; key: string } | null = null;
  try {
    if (matched.auth === "webhook") {
      // Authenticated by the provider's signature over the exact bytes; no API key or Idempotency-Key.
      const raw = new Uint8Array(await req.arrayBuffer());
      const result = await matched.handler({ req, params, principal: null, body: undefined, form: null, idemKey: null, url, raw });
      if (result.status < 300) backgroundWork(defer);
      return json(result.status, result.body);
    }
    if (matched.auth === "party") principal = await authenticateParty(req, params.id!, { claimId: params.claimId, claimAction: matched.claimAction });
    else if (matched.auth !== "none") {
      principal = await authenticateApiKey(req);
      if (matched.auth === "tenant" && principal.kind !== "tenant") throw new ForbiddenError("This endpoint requires a tenant API key");
      if (matched.auth === "ops" && principal.kind !== "ops") throw new ForbiddenError("This endpoint requires the Kautions operator key");
    }

    let body: unknown = undefined;
    let form: FormData | null = null;
    if (method === "POST" || method === "PATCH") {
      const key = readIdempotencyKey(req);
      const raw = new Uint8Array(await req.arrayBuffer());
      const contentType = req.headers.get("content-type") ?? "";
      if (contentType.startsWith("multipart/form-data")) {
        form = await new Request(req.url, { method: "POST", headers: { "content-type": contentType }, body: raw }).formData();
      } else if (raw.byteLength > 0) {
        try {
          body = JSON.parse(new TextDecoder().decode(raw));
        } catch {
          throw new ValidationError("Request body must be JSON");
        }
      }
      const requestHash = sha256Hex(Buffer.concat([Buffer.from(`${method} ${url.pathname}\n`), Buffer.from(raw)]));
      const replay = await beginIdempotent(principal?.scope ?? "anon", key, method, url.pathname, requestHash);
      if (replay) return json(replay.status, await fromIdempotency(replay.body, principal, req), { "idempotent-replayed": "true" });
      idem = { scope: principal?.scope ?? "anon", key };
    }

    const result = await matched.handler({ req, params, principal, body, form, idemKey: idem?.key ?? null, url, raw: null });
    const snake = toSnake(result.body);
    if (idem) {
      await completeIdempotent(idem.scope, idem.key, { status: result.status, body: forIdempotency(snake) });
      backgroundWork(defer);
    }
    return json(result.status, snake);
  } catch (err) {
    if (err instanceof AppError && err.status < 500) {
      if (idem) await completeIdempotent(idem.scope, idem.key, { status: err.status, body: errorBody(err) });
      return json(err.status, errorBody(err));
    }
    if (idem) await abandonIdempotent(idem.scope, idem.key).catch(() => undefined);
    if (err instanceof AppError) {
      log.error("api.error", { path: url.pathname, code: err.code, message: err.message, details: err.details });
      return json(err.status, errorBody(err));
    }
    log.error("api.unhandled", { path: url.pathname, error: (err as Error).message, stack: (err as Error).stack });
    return json(500, { error: { code: "InternalError", message: "Internal server error" } });
  }
}
