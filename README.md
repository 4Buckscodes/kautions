# Kautions — MVP-1

Caution-fee custody and dispute management. Shortlet-first (`short_stay_ng@1.0.0`), built on a
vertical-agnostic core. Mock PSP / SMS / KYC adapters; production-shaped everything else.

## Run it

Requires Node 20+, Docker.

```bash
cp .env.example .env.local
docker compose up -d                 # Postgres 16 + MinIO (Object Lock bucket created by minio-init)
npm install
npm run db:migrate && npm run db:seed
npm run dev                          # http://localhost:3000  (ops console: /ops)
```

No Docker? Point `DATABASE_URL` at any Postgres 16 and set `OBJECT_STORE=local` (evidence goes to `.data/objects`).

```bash
npm test          # 50 tests against real Postgres (TEST_DATABASE_URL, default postgres://postgres@localhost:5432/kautions_test)
npm run typecheck
npm run demo      # 5-minute live demo (pauses for the PWA + ops steps)
npm run demo -- --auto   # same flow fully scripted over the API
npm run worker    # production background worker (timers + outbox); dev runs it in-process
```

## The 5-minute demo (spec §8)

1. `npm run demo` creates the Lekki escrow (₦100,000 + 5% fee = ₦105,000) and funds it, printing the
   COLLECTION ledger postings.
2. It prints the **holder link**. Open it in Chrome DevTools → iPhone 14 → *Record Check-In* →
   Network *Offline* → capture photos (each is SHA-256 hashed with Web Crypto and stored in IndexedDB;
   see the console) → back *Online*: the service worker's Background Sync uploads them and the server
   re-verifies every hash. Do the same for Check-Out.
3. The script files the ₦40,000 claim: ₦60,000 goes back to the guest instantly (watch the SMS in the
   server log), ₦40,000 stays held.
4. Open the printed **guest link** → *Contest claim*. Open `/ops` → the dispute shows with its SLA timer →
   *Review* → side-by-side Check-In vs Check-Out evidence → award ₦30,000 / refund ₦10,000 →
   *Confirm Settlement & Release Payouts*. The script prints the clearing postings; held balance is ₦0.

The curl commands from the spec work as written, plus an `Authorization: Bearer kt_test_demo_tenant_key`
header (see *Deviations*).

## Architecture

```
profiles/short_stay_ng/1.0.0.json   Layer B: lexicon, windows, fees, evidence slots, taxonomy (verbatim from spec §4)
db/migrations/0001_core.sql         Layer A DDL: spec §5 + integrity additions (marked ADDITION)
src/core/                           Layer A — no vertical terms (enforced by tests/architecture.test.ts)
  profiles/   ProfileRegistry.load(profileId, version) + strict schema; unsupported asks fail at load
  escrow/     state machine, create/fund/check-in/check-out, read models (graph, ops queue)
  claims/     atomic claim + partial release, payer accept/contest
  disputes/   mediator adjudication (split / uphold / dismiss, senior escalation)
  ledger/     double-entry postings (spec §6 rules)
  timers/     claim-window expiry refunds + the Silence Rule sweep
  outbox/     transactional outbox: HMAC-signed webhooks, SMS, PSP payouts
  evidence/   SHA-256 verified, write-once object storage (S3/MinIO or local)
  adapters/   IPaymentProvider, INotificationProvider, IKycProvider (+ mocks)
  http/       /v1 router: API-key auth, enforced Idempotency-Key, error mapping
src/app/                            Next.js 15: /v1 API mount, party PWA (/e/:id), ops console (/ops)
public/sw.js                        offline shell + Background Sync evidence replay
```

### Guarantees and where they're enforced

| Invariant | Enforced by |
|---|---|
| Debits = credits per transaction | `assertBalanced` in code **and** a deferred constraint trigger in Postgres |
| Ledger and audit log can't be edited | append-only triggers; audit rows are hash-chained per escrow (`verifyAuditChain`) |
| Uncontested funds never encumbered | claim filing + partial release in one SERIALIZABLE tx under a row lock |
| Silence ≠ approval | sweep moves silent claims to `IN_MEDIATION`; profile schema rejects `silence_auto_approves_claim: true` |
| Escrows pinned to profile version | `profile_id` + `profile_version` FK; every rule is read from the pinned version |
| No duplicate money movement | `Idempotency-Key` table + unique tx idempotency keys + idempotent PSP references |
| Evidence can't be swapped | client hash → server recomputes before anything else → S3 `ChecksumSHA256` → Object Lock bucket |
| No external calls inside DB transactions | PSP charge is reserve → charge → settle; payouts and messages go through the outbox |

### API

All mutating requests require `Idempotency-Key`. Tenant endpoints need the tenant API key; operator
endpoints need `KAUTIONS_OPS_API_KEY`.

| | |
|---|---|
| `POST /v1/escrows` · `GET /v1/escrows/:id` | tenant |
| `POST /v1/escrows/:id/{fund,cancel,evidence,check-in,check-out,claims}` | tenant (`evidence` is multipart: `file`, `slot_key`, `sha256`, `uploader_id`, `captured_at`) |
| `POST /v1/claims/:id/respond` | tenant |
| `POST /v1/disputes/:id/adjudicate` · `GET /v1/ops/escrows` · `POST /v1/ops/sweeps` | operator |
| `GET /v1/profiles/:id/:version` | tenant / operator |
| `/v1/party/escrows/:id/...` | party link token (`X-Party-Token`), used by the PWA |

Webhooks: `escrow.funded`, `checkin.recorded`, `checkout.recorded`, `claim.filed`, `claim.responded`,
`dispute.opened`, `escrow.released`, signed `X-Signature: sha256=<hmac>`.

## Deviations from the spec (and why)

- **Hard-coded 48h in the spec's claim handler** would violate the spec's own Layer A rule; windows come from the pinned profile.
- **T1's SQL is ambiguous** (`amount_kobo` exists in both joined tables); the test qualifies columns with `le.`.
- **T5** checks one COLLECTION transaction per escrow. Transaction idempotency keys are namespaced
  (`COLLECTION:<escrow>:<header key>`) instead of storing the raw header, so two tenants can't collide.
- **Payouts are `PENDING` until the PSP confirms**, not inserted as `SUCCESS` inside the DB transaction;
  `escrow.released` fires only once every payout has settled.
- **Adjudication posts two balanced transactions** (`PAYOUT_HOLDER`, `PAYOUT_PAYER`) rather than one 3-leg entry; totals are identical.
- **Auth was unspecified.** Added tenant API keys, a separate operator key, HMAC party links for the PWA, and basic auth on `/ops`.
- **Evidence upload endpoint** wasn't listed; added `POST /v1/escrows/:id/evidence`. Check-in/out require every profile slot.
- **`requires_quote` doesn't block filing** (the spec's own demo claim has no quote); the claim is flagged *quote not provided* for the mediator.
- **Profile flags core v1 can't honour** (`allow_multiple_claims`, `mileage_capture`, `meter_readings`, holder-borne fees, other release triggers) are rejected at load time, per the anti-goal rule.
- **`custom_fields_schema` required fields** are enforced at check-in (where the spec sends them); check-out only type-checks them.

## Not production-ready yet

- Paystack/Monnify, Termii/WhatsApp and Dojah adapters (interfaces exist; only mocks are implemented).
- PSP collection webhooks (funding is synchronous against the mock).
- Final cash-out ledger leg (settlement clearing → bank) once a real PSP confirms transfers.
- Real operator identity: the console's mediator picker is a demo stand-in behind basic auth.
- Party links don't expire; evidence media URLs expire after 15 minutes.
- The S3/MinIO object store path is implemented but was not exercised in CI (tests use the local store).
