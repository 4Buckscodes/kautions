// Capability links for the two parties (opened from SMS) and short-lived signed media URLs.
import { randomBytes } from "node:crypto";
import { appBaseUrl, partyInvitationTtlDays, secret } from "./util/config";
import { hmacSha256Hex, safeEqual } from "./util/crypto";

const sig = (msg: string) => hmacSha256Hex(secret("APP_SECRET"), msg).slice(0, 40);

// Excludes 0/O/1/I and L, which is easily confused with 1 in small SMS type.
export const LINK_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** Six deterministic, unambiguous characters, grouped for people (the separator is not part of the alphabet). */
export function linkCode(escrowId: string, userId: string): string {
  let n = BigInt(`0x${hmacSha256Hex(secret("APP_SECRET"), `linkcode:${escrowId}:${userId}`)}`);
  const base = BigInt(LINK_CODE_ALPHABET.length);
  let raw = "";
  for (let i = 0; i < 6; i++) {
    raw = LINK_CODE_ALPHABET[Number(n % base)]! + raw;
    n /= base;
  }
  return `${raw.slice(0, 3)}·${raw.slice(3)}`;
}

const USER_PART = /^[A-Za-z0-9_-]{1,64}$/;
const NONCE = /^[A-Za-z0-9_-]{22}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const canonicalNonce = (nonce: string) => NONCE.test(nonce) && Buffer.from(nonce, "base64url").toString("base64url") === nonce;
export const newPartyNonce = () => randomBytes(16).toString("base64url");

export type PartyTokenState = { nonce: string; expiresAt: Date };
export type ParsedPartyToken = PartyTokenState & { userId: string };

/** UTC whole seconds keep the signed expiry and the database expiry exactly aligned. */
export function partyInvitationExpiry(now = new Date(), days = partyInvitationTtlDays()): Date {
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error("Invitation TTL must be a whole number from 1 to 365");
  return new Date(Math.floor(now.getTime() / 1000) * 1000 + days * 86_400_000);
}

const invitationSignature = (escrowId: string, userId: string, nonce: string, exp: number) =>
  Buffer.from(hmacSha256Hex(secret("APP_SECRET"), `party-invitation:v2:${escrowId}:${userId}:${nonce}:${exp}`), "hex").subarray(0, 24).toString("base64url");

/** Pure signer. Real issuance passes a persisted random nonce/expiry; authentication must also check that state. */
export function partyToken(escrowId: string, userId: string, state?: Partial<PartyTokenState> | Date): string {
  const opts = state instanceof Date ? { expiresAt: state } : state ?? {};
  const nonce = opts.nonce ?? newPartyNonce();
  const expiresAt = opts.expiresAt ?? partyInvitationExpiry();
  const exp = Math.floor(expiresAt.getTime() / 1000);
  if (!USER_PART.test(userId) || !canonicalNonce(nonce) || !Number.isSafeInteger(exp) || exp <= 0) throw new Error("Invalid party invitation state");
  return `${userId}.${nonce}.${exp}.${invitationSignature(escrowId, userId, nonce, exp)}`;
}

/** Verifies only the signed token; party routes must additionally check persisted expiry, nonce and revocation. */
export function parsePartyToken(escrowId: string, token: string | null | undefined, now = new Date()): ParsedPartyToken | null {
  if (typeof token !== "string" || token.length > 180) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [userId, nonce, rawExp, signature] = parts as [string, string, string, string];
  if (!USER_PART.test(userId) || !canonicalNonce(nonce) || !/^[1-9]\d{0,10}$/.test(rawExp) || !SIGNATURE.test(signature)) return null;
  const exp = Number(rawExp);
  if (!Number.isSafeInteger(exp) || exp <= Math.floor(now.getTime() / 1000) || !safeEqual(signature, invitationSignature(escrowId, userId, nonce, exp))) return null;
  return { userId, nonce, expiresAt: new Date(exp * 1000) };
}

export function verifyPartyToken(escrowId: string, token: string | null | undefined, now = new Date()): string | null {
  return parsePartyToken(escrowId, token, now)?.userId ?? null;
}

/** Old format, accepted only for pre-migration escrows with a still-valid, explicitly stored grace period. */
export function legacyPartyToken(escrowId: string, userId: string): string {
  return `${userId}.${sig(`party:${escrowId}:${userId}`)}`;
}

export function verifyLegacyPartyToken(escrowId: string, token: string | null | undefined): string | null {
  if (typeof token !== "string" || token.length > 100) return null;
  const m = /^([0-9a-f-]{36})\.([0-9a-f]{40})$/i.exec(token);
  if (!m || !UUID.test(m[1]!) || !safeEqual(m[2]!, sig(`party:${escrowId}:${m[1]}`))) return null;
  return m[1]!.toLowerCase();
}

export function partyUrl(escrowId: string, token: string, path = "", origin?: string): string {
  return `${appBaseUrl(origin)}/e/${escrowId}${path}?t=${encodeURIComponent(token)}`;
}

/** Resolves the current stored invitation; never issues or revives one implicitly. */
export async function partyLink(escrowId: string, userId: string, path = "", origin?: string): Promise<string | null> {
  const { getPartyInvitationToken } = await import("./escrow/invitations");
  const token = await getPartyInvitationToken(escrowId, userId);
  return token ? partyUrl(escrowId, token, path, origin) : null;
}

const SMS_TOKEN = /^[A-Za-z0-9_-]{44}$/;
export const isSmsClaimToken = (token: string | null | undefined): token is string => typeof token === "string" && SMS_TOKEN.test(token);

/** The short SMS URL carries a random, revocable claim capability (22 UUID + 22 nonce characters). */
export function smsClaimLink(token: string, origin?: string): string {
  if (!isSmsClaimToken(token)) throw new Error("Invalid SMS claim token");
  return `${appBaseUrl(origin)}/s/${token}`;
}

/** Relative, expiring URL for one evidence object (the "pre-signed GET"). */
export function signedMediaPath(evidenceId: string, ttlSeconds = 15 * 60): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  return `/media/${evidenceId}?exp=${exp}&sig=${sig(`media:${evidenceId}:${exp}`)}`;
}

export function verifyMediaSignature(evidenceId: string, exp: string | null, signature: string | null): boolean {
  if (!exp || !signature || !/^\d+$/.test(exp)) return false;
  if (Number(exp) < Date.now() / 1000) return false;
  return safeEqual(signature, sig(`media:${evidenceId}:${exp}`));
}

/** Capability for one visitor's demo escrow (hub + mediator view). */
export const demoToken = (escrowId: string): string => sig(`demo:${escrowId}`);

export function verifyDemoToken(escrowId: string, token: string | null | undefined): boolean {
  return !!token && safeEqual(token, demoToken(escrowId));
}
