// Drizzle mirror of db/migrations/*.sql (Layer A). The SQL files are the source of truth for DDL;
// this file gives typed queries. Keep both in sync.
import {
  bigint,
  bigserial,
  boolean,
  index,
  uniqueIndex,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const kobo = (name: string) => bigint(name, { mode: "number" });

export const verticalProfiles = pgTable(
  "vertical_profiles",
  {
    profileId: varchar("profile_id", { length: 64 }).notNull(),
    version: varchar("version", { length: 32 }).notNull(),
    configJson: jsonb("config_json").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.profileId, t.version] })],
);

export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 255 }).notNull(),
  apiKeyHash: varchar("api_key_hash", { length: 64 }).notNull(),
  webhookUrl: text("webhook_url"),
  webhookSecret: varchar("webhook_secret", { length: 128 }),
  defaultProfileId: varchar("default_profile_id", { length: 64 }).notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const USER_ROLES = ["USER", "OPERATOR", "SENIOR_OPERATOR", "ADMIN"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  phone: varchar("phone", { length: 32 }).notNull().unique(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  fullName: varchar("full_name", { length: 255 }).notNull(),
  kycTier: smallint("kyc_tier").notNull().default(1),
  bvnNinHash: varchar("bvn_nin_hash", { length: 64 }),
  bankCode: varchar("bank_code", { length: 16 }),
  accountNumber: varchar("account_number", { length: 32 }),
  role: varchar("role", { length: 32 }).$type<UserRole>().notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  anonymizedAt: ts("anonymized_at"),
  // Operator sign-in (migration 0005). Only operator roles can hold a password.
  passwordHash: text("password_hash"),
  passwordSetAt: ts("password_set_at"),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: ts("locked_until"),
  lastLoginAt: ts("last_login_at"),
});

export const subjectsOfDeposit = pgTable("subjects_of_deposit", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  holderId: uuid("holder_id").notNull(),
  profileId: varchar("profile_id", { length: 64 }).notNull(),
  externalRef: varchar("external_ref", { length: 128 }).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  city: varchar("city", { length: 128 }).notNull(),
  attributesJson: jsonb("attributes_json").notNull().default({}),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const ESCROW_STATES = [
  "CREATED",
  "FUNDED",
  "ACTIVE_ENGAGEMENT",
  "CLAIM_WINDOW_OPEN",
  "CLAIM_PENDING_RESPONSE",
  "IN_MEDIATION",
  "ADJUDICATED_AND_SETTLED",
  "REFUNDED_FULL",
  "CANCELLED",
] as const;
export type EscrowState = (typeof ESCROW_STATES)[number];
/** States with no exits: the escrow is closed and its retention clock runs. */
export const TERMINAL_STATES: readonly EscrowState[] = ["ADJUDICATED_AND_SETTLED", "REFUNDED_FULL", "CANCELLED"];

export const escrows = pgTable("escrows", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  subjectId: uuid("subject_id").notNull(),
  payerId: uuid("payer_id").notNull(),
  holderId: uuid("holder_id").notNull(),
  profileId: varchar("profile_id", { length: 64 }).notNull(),
  profileVersion: varchar("profile_version", { length: 32 }).notNull(),
  amountKobo: kobo("amount_kobo").notNull(),
  feeKobo: kobo("fee_kobo").notNull(),
  heldBalanceKobo: kobo("held_balance_kobo").notNull(),
  currency: varchar("currency", { length: 8 }).notNull().default("NGN"),
  state: varchar("state", { length: 48 }).$type<EscrowState>().notNull(),
  psspRef: varchar("pssp_ref", { length: 128 }),
  claimDeadlineAt: ts("claim_deadline_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  closedAt: ts("closed_at"),
  evidencePurgedAt: ts("evidence_purged_at"),
  piiPurgedAt: ts("pii_purged_at"),
  retentionHold: boolean("retention_hold").notNull().default(false),
  retentionHoldReason: text("retention_hold_reason"),
  retentionHoldAt: ts("retention_hold_at"),
});
export type Escrow = typeof escrows.$inferSelect;

export const INSPECTION_TYPES = ["CHECK_IN", "CHECK_OUT"] as const;
export type InspectionType = (typeof INSPECTION_TYPES)[number];

export const inspectionRecords = pgTable("inspection_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  escrowId: uuid("escrow_id").notNull(),
  recordType: varchar("record_type", { length: 32 }).$type<InspectionType>().notNull(),
  recordedBy: uuid("recorded_by").notNull(),
  payloadJson: jsonb("payload_json").notNull().default({}),
  clientTs: ts("client_ts").notNull(),
  serverTs: ts("server_ts").notNull().defaultNow(),
});

export const evidenceItems = pgTable("evidence_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  escrowId: uuid("escrow_id").notNull(),
  inspectionId: uuid("inspection_id"),
  uploaderId: uuid("uploader_id").notNull(),
  slotKey: varchar("slot_key", { length: 64 }).notNull(),
  mediaUrl: text("media_url").notNull(),
  sha256Hash: varchar("sha256_hash", { length: 64 }).notNull(),
  capturedAt: ts("captured_at").notNull(),
  uploadedAt: ts("uploaded_at").notNull().defaultNow(),
  purgedAt: ts("purged_at"),
  claimId: uuid("claim_id"),
  contentType: varchar("content_type", { length: 128 }).notNull(),
  byteSize: bigint("byte_size", { mode: "number" }).notNull(),
});
export type EvidenceItem = typeof evidenceItems.$inferSelect;

export const CLAIM_STATES = ["FILED", "ACCEPTED_BY_PAYER", "CONTESTED_BY_PAYER", "ESCALATED_SILENCE", "RESOLVED"] as const;
export type ClaimState = (typeof CLAIM_STATES)[number];

export const claims = pgTable("claims", {
  id: uuid("id").primaryKey().defaultRandom(),
  escrowId: uuid("escrow_id").notNull(),
  filerId: uuid("filer_id").notNull(),
  reasonCode: varchar("reason_code", { length: 64 }).notNull(),
  claimedAmountKobo: kobo("claimed_amount_kobo").notNull(),
  description: text("description").notNull(),
  state: varchar("state", { length: 32 }).$type<ClaimState>().notNull(),
  responseDeadlineAt: ts("response_deadline_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  payerResponseText: text("payer_response_text"),
  respondedAt: ts("responded_at"),
});
export type Claim = typeof claims.$inferSelect;

/** Random bearer capabilities for payer/holder PWA access. Raw tokens are never persisted. */
export const partyAccessTokens = pgTable("party_access_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  escrowId: uuid("escrow_id").notNull(),
  userId: uuid("user_id").notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull(),
  purpose: varchar("purpose", { length: 32 }).notNull().default("party"),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  revokedAt: ts("revoked_at"),
}, (t) => [
  uniqueIndex("uq_party_access_tokens_hash").on(t.tokenHash),
  index("idx_party_access_tokens_scope").on(t.escrowId, t.userId, t.purpose),
  index("idx_party_access_tokens_expiry").on(t.expiresAt),
]);

/** The claim SMS bearer token is random; only its digest is persisted. */
export const smsClaimTokens = pgTable("sms_claim_tokens", {
  claimId: uuid("claim_id").primaryKey(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  revokedAt: ts("revoked_at"),
}, (t) => [index("idx_sms_claim_tokens_expiry").on(t.expiresAt)]);

export const DISPUTE_DECISIONS = ["SPLIT_CUSTOM", "UPHELD_CLAIMANT", "DISMISSED_CLAIMANT"] as const;
export type DisputeDecision = (typeof DISPUTE_DECISIONS)[number];

export const disputes = pgTable("disputes", {
  id: uuid("id").primaryKey().defaultRandom(),
  claimId: uuid("claim_id").notNull().unique(),
  mediatorId: uuid("mediator_id"),
  decision: varchar("decision", { length: 32 }).$type<DisputeDecision>(),
  awardedHolderKobo: kobo("awarded_holder_kobo"),
  refundedPayerKobo: kobo("refunded_payer_kobo"),
  rationale: text("rationale"),
  resolvedAt: ts("resolved_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  openedReason: varchar("opened_reason", { length: 32 }).$type<"CONTESTED" | "PAYER_SILENCE">().notNull(),
  requiresSenior: boolean("requires_senior").notNull().default(false),
});
export type Dispute = typeof disputes.$inferSelect;

export const TX_TYPES = [
  "COLLECTION",
  "FEE_DEDUCTION",
  "PARTIAL_RELEASE",
  "FULL_REFUND",
  "PAYOUT_HOLDER",
  "PAYOUT_PAYER",
] as const;
export type TxType = (typeof TX_TYPES)[number];
export type TxStatus = "PENDING" | "SUCCESS" | "FAILED";

export const transactions = pgTable("transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  escrowId: uuid("escrow_id").notNull(),
  txType: varchar("tx_type", { length: 32 }).$type<TxType>().notNull(),
  amountKobo: kobo("amount_kobo").notNull(),
  recipientId: uuid("recipient_id"),
  psspTxRef: varchar("pssp_tx_ref", { length: 128 }),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull().unique(),
  status: varchar("status", { length: 32 }).$type<TxStatus>().notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  failureReason: text("failure_reason"),
  payoutAttempt: integer("payout_attempt").notNull().default(0),
});
export type Transaction = typeof transactions.$inferSelect;

export const LEDGER_ACCOUNTS = [
  "CASH_PSSP_CLEARING",
  "ESCROW_LIABILITY_DEPOSITS",
  "ESCROW_LIABILITY_CONTESTED",
  "REVENUE_CUSTODY_FEES",
  "SETTLEMENT_CLEARING_PAYER",
  "SETTLEMENT_CLEARING_HOLDER",
] as const;
export type LedgerAccount = (typeof LEDGER_ACCOUNTS)[number];
export type Direction = "DEBIT" | "CREDIT";

export const ledgerEntries = pgTable("ledger_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  transactionId: uuid("transaction_id").notNull(),
  accountCode: varchar("account_code", { length: 64 }).$type<LedgerAccount>().notNull(),
  direction: varchar("direction", { length: 8 }).$type<Direction>().notNull(),
  amountKobo: kobo("amount_kobo").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});
export type LedgerEntry = typeof ledgerEntries.$inferSelect;

export const auditLogs = pgTable("audit_logs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  escrowId: uuid("escrow_id").notNull(),
  actorId: uuid("actor_id"),
  action: varchar("action", { length: 64 }).notNull(),
  prevState: varchar("prev_state", { length: 64 }),
  newState: varchar("new_state", { length: 64 }),
  payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  prevHash: varchar("prev_hash", { length: 64 }),
  payloadJson: jsonb("payload_json").notNull().default({}),
});
export type AuditLog = typeof auditLogs.$inferSelect;

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    scope: varchar("scope", { length: 64 }).notNull(),
    key: varchar("key", { length: 128 }).notNull(),
    method: varchar("method", { length: 8 }).notNull(),
    path: text("path").notNull(),
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    status: varchar("status", { length: 16 }).$type<"IN_PROGRESS" | "COMPLETED">().notNull(),
    responseStatus: integer("response_status"),
    responseBody: jsonb("response_body"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.scope, t.key] })],
);

export type OutboxKind = "WEBHOOK" | "NOTIFICATION" | "PAYOUT";
export const outboxEvents = pgTable("outbox_events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  kind: varchar("kind", { length: 16 }).$type<OutboxKind>().notNull(),
  tenantId: uuid("tenant_id"),
  escrowId: uuid("escrow_id"),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  payloadJson: jsonb("payload_json").notNull(),
  status: varchar("status", { length: 16 }).$type<"PENDING" | "DONE" | "FAILED">().notNull().default("PENDING"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: ts("next_attempt_at").notNull().defaultNow(),
  lastError: text("last_error"),
  createdAt: ts("created_at").notNull().defaultNow(),
  processedAt: ts("processed_at"),
});

export type JobRunStatus = "RUNNING" | "SUCCESS" | "FAILED";
export type JobRunTrigger = "cron" | "manual";
/** One execution of a scheduled job (see core/jobs/runs.ts). */
export const jobRuns = pgTable(
  "job_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobName: varchar("job_name", { length: 64 }).notNull(),
    trigger: varchar("trigger", { length: 16 }).$type<JobRunTrigger>().notNull().default("cron"),
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
    status: varchar("status", { length: 16 }).$type<JobRunStatus>().notNull().default("RUNNING"),
    summaryJson: jsonb("summary_json").$type<Record<string, unknown>>().notNull().default({}),
    error: text("error"),
  },
  (t) => [index("idx_job_runs_job_started").on(t.jobName, t.startedAt.desc())],
);
export type JobRun = typeof jobRuns.$inferSelect;
