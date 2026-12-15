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
Next/font builds use the checked-in OFL-licensed Geist mirror by default; no Google request is made at runtime or build time. `NEXT_FONT_GOOGLE_MOCKED_RESPONSES` can override the mirror if needed.

```bash
npm test          # Vitest against real Postgres (TEST_DATABASE_URL, default postgres://postgres@localhost:5432/kautions_test)
npm run typecheck
npm run demo      # 5-minute live demo (pauses for the PWA + ops steps)
npm run demo -- --auto   # same flow fully scripted over the API
npm run worker    # production background worker (timers + outbox); dev runs it in-process
```

Browser checks (after seeding and starting the dev server): `npx playwright install chromium`, then `npm run test:e2e` and `npm run test:fonts`. Set `BASE` if the server is not on port 3000 and `CHROMIUM` if using an existing Chromium binary. The handoff check writes screenshots and `report.json` to `/tmp/kautions-handoff-screens` by default (`SCREENSHOTS` overrides it). The offline check verifies that private party HTML and tokens are never cached and that offline navigation shows only a generic shell with fonts. `npm audit --audit-level=high` is also run in CI.

## Deploying: Vercel + Neon + Cloudflare R2

- **Vercel** project `kautions`, functions in `iad1` (US East, in the same region as the Neon database), Node 22. `npm run vercel-build` applies
  migrations and seeds profiles before `next build` on production deploys (previews only with
  `MIGRATE_ON_PREVIEW=true`; `SEED_DEMO_DATA=true` also seeds the demo tenant). Migrations use
  `DATABASE_URL_UNPOOLED` and an advisory lock, so concurrent builds are safe.
- **Neon** (Vercel Marketplace) provides `DATABASE_URL` (pooled, used by the app) and `DATABASE_URL_UNPOOLED`.
- **Cloudflare R2** stores evidence through the S3 API: set `OBJECT_STORE=s3`, `S3_ENDPOINT`,
  `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_REGION=auto`. Objects are written once
  (`If-None-Match: *`) with a SHA-256 checksum; add an R2 bucket lock rule for WORM retention.
- **Background work**: outbox delivery runs via Next.js `after()` once each API response is sent; timer
  sweeps run from Vercel Cron (`/api/cron/sweeps`, authenticated with `CRON_SECRET`, daily in
  `vercel.json` so it works on every plan; use `*/5 * * * *` on Pro) and opportunistically on traffic,
  at most once a minute (advisory-locked).
- `/ops` needs a named operator account (see "Operator accounts" below).
- Deployments are behind Vercel Authentication by default, so party links and the payment webhook only
  work for logged-in team members until you add a custom domain or a protection exception.

## Operator accounts (`/ops`)

Every mediator signs in at `/ops/login` with their own email and password. The signed-in operator is the
deciding mediator (no dropdown) and is recorded as `actor_id` in the audit log for adjudications, legal
hold place/release and payout re-dispatch. The page header shows "Signed in as <name> (<role>)" and a sign-out button.

- **Passwords**: Node `crypto.scrypt` (N=32768, r=8, p=1), random 16-byte salt per password, parameters stored in
  the hash string, constant-time comparison. Minimum 12 characters; common and name/email-based passwords are
  rejected. Only OPERATOR, SENIOR_OPERATOR and ADMIN users can hold a password (a database CHECK enforces it);
  the seeded demo mediators have none and can never sign in.
- **Session**: HMAC-SHA256 signed cookie (key derived from `APP_SECRET`), HttpOnly, SameSite=Lax, `Secure` in
  production (`__Host-` prefixed), 12 hours, payload `{uid, role, exp}` plus the password version. The Edge
  middleware only verifies signature and expiry; every page and server action then reloads the operator from the
  database and rejects a missing, demoted or locked operator, so revocation is immediate. Changing a password
  signs out that operator's other sessions. Sign-out clears the cookie (the token is stateless: a copied
  cookie stays valid until it expires or the password changes).
- **Login hardening**: one generic error for every failure (no user enumeration), a constant minimum delay
  (`OPS_LOGIN_DELAY_MS`, default 600 ms), lockout for 15 minutes after 5 consecutive failures, failures
  logged without passwords. The `next` redirect only accepts same-site paths under `/ops`.
- **Machine API**: `/v1/ops/*` and `/v1/disputes/*` keep using `KAUTIONS_OPS_API_KEY`. It is a shared service
  credential with no personal identity, so audit entries made through it still have `actor_id = null`.

### Transition from the shared password and first admin

The old `OPS_BASIC_AUTH_USER` / `OPS_BASIC_AUTH_PASSWORD` login is a fallback **only while no operator has a
password**, so the live site is never locked out before the first account exists. The Edge middleware cannot
query the database, so it only decides cheaply: valid session cookie, or (if configured) a valid basic-auth
header, goes on to the server; the server (`resolveOpsPrincipal`) decides the mode from the database:
`accounts` (any operator has a password: basic auth is rejected from then on), `legacy` (none yet, basic
auth configured), `open` (development, nothing configured) or `disabled` (production, nothing: the middleware
asks `/ops/availability` and answers 503).

First admin without shell access: set `OPS_BOOTSTRAP_EMAIL` and `OPS_BOOTSTRAP_PASSWORD` (Sensitive, Production)
in Vercel and redeploy. The production build creates one ADMIN only if no operator has a password yet and the
email is not an existing account; it never overwrites a password and never logs it. Sign in, then **remove both
variables** (and the old `OPS_BASIC_AUTH_*`). Locally or from a shell:

```
npx tsx scripts/create-operator.ts --email ada@example.com --name "Ada Obi" --role SENIOR_OPERATOR   # prints a generated password once
echo "a long passphrase" | npx tsx scripts/create-operator.ts --email ... --name ... --role ADMIN --password-stdin
```

## Data retention

A daily job (`/api/cron/retention`, Vercel Cron, `CRON_SECRET`) removes data once an escrow has closed
(settled, fully refunded or cancelled) **and** all its payouts have settled:

| Data | Removed | How |
|---|---|---|
| Photos and videos | 12 months after closing | File deleted from the object store; the row, slot, size and **SHA-256 fingerprint stay** as proof |
| Personal details | 6 years after closing | Names, phones, emails and bank details anonymised once *all* of a user's escrows are past 6 years; claim text, mediator rationale and inspection notes replaced |
| Money records | never | Ledger, transactions and the audit trail are kept (append-only) |
| Delivered outbox rows / idempotency keys | 30 / 7 days | Deleted |

- Defaults come from `RETENTION_EVIDENCE_MONTHS` / `RETENTION_PERSONAL_DATA_YEARS`; a profile can override
  them with a `retention: { evidence_months, personal_data_years }` block. Staff accounts are never anonymised.
- **Legal hold**: operators can place a hold on an escrow (reason required, `POST /v1/ops/escrows/:id/retention-hold`
  or the Data retention card in `/ops`). Nothing is removed while it is on. A hold cannot be placed after
  personal data has been removed.
- The audit trail never contains free text, only digests (`rationale_sha256`, `custom_fields_sha256`), so it
  stays permanently append-only and tamper-evident. Entries written before this change keep their original text.
- A bucket lock rule on the evidence bucket blocks deletion: set its retention to 12 months or less. The
  deploy build reports whether deletion works (`object store delete OK`).
- The legal retention periods for your business are a question for a lawyer; the defaults are a starting point.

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
| `POST /v1/subjects` · `PATCH /v1/subjects/:id` | tenant; optional `attributes_json.photo_url` (HTTPS, exact `ALLOWED_PHOTO_HOSTS`, otherwise ignored) |
| `POST /v1/escrows` · `GET /v1/escrows/:id` | tenant; GET also accepts the operator key |
| `POST /v1/escrows/:id/{fund,cancel,evidence,check-in,check-out,claims}` | tenant (`evidence` is multipart: `file`, `slot_key`, `sha256`, `uploader_id`, `captured_at`) |
| `POST /v1/claims/:id/respond` | tenant |
| `POST /v1/claims/:id/revoke-sms-link` | tenant (own claim) or operator; idempotent revocation of the claim SMS link |
| `POST /v1/ops/claims/:id/revoke-sms-link` | operator; same idempotent revocation |
| `GET /v1/escrows/:id/party-links` | owning tenant or operator; current invitation URLs and expiry/revocation status |
| `POST /v1/escrows/:id/party-links/{payer,holder}/revoke` | owning tenant or operator; idempotent revocation for one party (omit `/{payer,holder}` to revoke both) |
| `POST /v1/escrows/:id/party-links/{payer,holder}/rotate` | owning tenant or operator; issue a fresh link and invalidate the previous one (omit `/{payer,holder}` to rotate both; optional `ttl_days`, 1–365) |
| `POST /v1/escrows/:id/checkout` | tenant (hosted checkout; also `/v1/party/escrows/:id/checkout` for the payer's link) |
| `POST /v1/disputes/:id/adjudicate` · `GET /v1/ops/escrows` · `POST /v1/ops/sweeps` · `POST /v1/ops/transactions/:id/redispatch` | operator (shared `KAUTIONS_OPS_API_KEY`, no personal identity) |
| `POST /v1/webhooks/psp` | payment provider (signature-authenticated) |
| `GET /v1/profiles/:id/:version` | tenant / operator |
| `/v1/party/escrows/:id/...` | party link token (`X-Party-Token`), used by the PWA |

Escrow creation and the trusted graph expose `links` with the `payer` / `holder` URL fields and `payer_link_code` / `holder_link_code`. `links.payer_link` / `links.holder_link` contain `{ url, link_code, status, expires_at, revoked_at }`; `payer.link_code` and `holder.link_code` mirror the codes. Each code is six unambiguous characters grouped `ABC·DEF` (the separator is only for readability). Include the matching code in the SMS you send; it is deterministic, party-specific and derived from `APP_SECRET`, with no stored state. The invitation URLs themselves are different: each is an HMAC-signed bearer token bound to the escrow and party, with a random 128-bit generation and a stored expiry. New escrows receive separate payer/holder invitations in the same transaction; repeated trusted reads return the same active URL, and expired or revoked URLs are `null`. The default TTL is 30 days from issuance (`PARTY_INVITATION_TTL_DAYS`, 1–365); reads never renew it. The owning tenant or an operator can revoke one or both, or rotate to issue fresh links and invalidate the old ones. Revocation is idempotent; rotation is idempotent for the same `Idempotency-Key`. The raw invitation bearer is not stored in the invitation table or invitation-management idempotency responses; new/rotated rows store its SHA-256 digest. For escrows that existed before migration `0007`, old deterministic `/e/` links remain usable for at most 30 days from migration, only while not revoked or rotated; new escrows never accept that format. Rotate invitations after changing `APP_SECRET`. The claim SMS remains separate: a compact payer-only `/s/<token>` link (128 random bits; only the SHA-256 digest is stored in its token table), expiring at the claim response deadline and revoked on response/silence escalation or explicitly. It never upgrades to a general invitation; old permanent `/s/` links are intentionally not accepted. The tenant claim-filing response includes `claim_sms_link`; it is not returned to the holder’s party API. The production claim message fits in 160 characters. Party graph responses do not expose the other party’s link or phone; settled dispute decisions and financial facts are visible, while mediator identity, escalation flags and the other party’s provider references are redacted. The payer sees sealed check-in evidence after recording, and check-out/claim evidence only once a claim exists.

Subject creation requires an active `profile_id` (or an active tenant default); subject profile and holder references are immutable after creation. The service worker caches only public assets and a generic offline shell: private HTML, RSC, API and evidence are network-only, and older shell caches are removed on activation.

The demo subject uses a licensed Unsplash photo by [Clay Banks](https://unsplash.com/@claybanks) ([photo](https://unsplash.com/photos/a-living-room-filled-with-furniture-and-a-large-window-KjkZqlBayFc), [license](https://unsplash.com/license)); it is illustrative, not a photo of a real Lekki listing. The demo serves a cropped local copy for reliable/offline rendering; production tenant URLs remain subject to `ALLOWED_PHOTO_HOSTS`. Set `ALLOWED_PHOTO_HOSTS=images.unsplash.com` to display the seeded photo; configure your own exact hostnames for real tenants.

Webhooks: `escrow.funded`, `checkin.recorded`, `checkout.recorded`, `claim.filed`, `claim.responded`,
`dispute.opened`, `escrow.released`, signed `X-Signature: sha256=<hmac>`.

## Payments: Paystack

Set `PAYMENT_PROVIDER=paystack`, `PAYSTACK_SECRET_KEY=sk_test_...` (or `sk_live_...`) and `PAYSTACK_WEBHOOK_SECRET=whsec_...`. Then, in the Paystack dashboard:

1. **Webhook URL** → `https://<your-host>/v1/webhooks/psp`. Requests are authenticated by HMAC-SHA512: the `Paystack-Signature` header (keyed with the `whsec_` webhook signing secret, timestamped, 5-minute replay window, several `v1` entries during secret rotation) or the legacy `x-paystack-signature` header (keyed with the secret key). Either one verifying is enough. Don't delete the secret key in the dashboard before `PAYSTACK_WEBHOOK_SECRET` is set, or webhooks will be rejected.
2. **Transfers**: turn off OTP for transfers (otherwise API payouts come back as `otp` and are marked failed), and keep a Paystack balance to pay out from.
3. Payer and holder users need `bank_code` + `account_number` for payouts (Paystack transfer recipients are created on first payout).

How money moves:

| Step | Paystack call | Settles when |
|---|---|---|
| Guest pays (hosted checkout) | `POST /v1/escrows/:id/checkout` or the **Pay** button in the guest app → `/transaction/initialize` | `charge.success` webhook |
| Saved card | `POST /v1/escrows/:id/fund` with `pssp_token: "AUTH_..."` → `/transaction/charge_authorization` | immediately (`200`) or later (`202` + webhook) |
| Payment made elsewhere on Kautions' Paystack account | `POST /v1/escrows/:id/fund` with `pssp_token: "<paystack reference>"` → `/transaction/verify` | immediately; must match the amount exactly and can fund only one escrow |
| Refunds, partial releases, mediator payouts | outbox → `/transferrecipient` + `/transfer` | `transfer.success` / `transfer.failed` / `transfer.reversed` webhooks |

Safety rules: every Paystack reference is derived deterministically from our idempotency key (`kt-<sha256>`), so retries never double-charge or double-pay. A provider reference can settle only one transaction (unique index). A charge whose amount differs from what was asked for is never applied (ops alert). A late payment on a superseded checkout is booked as a duplicate owed back to the payer, never a second funding. Failed or reversed payouts block `escrow.released` and show in `/ops` with a **Re-dispatch payout** button (a fresh Paystack reference per attempt). A reconciliation sweep re-checks anything pending for over 5 minutes in case a webhook was missed, and expires unpaid checkouts after an hour.

With `PAYMENT_PROVIDER=mock`, the **Pay** button opens a local `/mock-checkout` page that simulates the same webhook path.

The adapter was built against Paystack's published OpenAPI spec (PaystackOSS/openapi) and is tested against an in-memory fake of that API (`tests/fake-paystack.ts`). It has **not** been run against Paystack's live test mode yet.

## Real SMS with Termii

Set `NOTIFICATION_PROVIDER=termii` plus:

| Variable | Notes |
|---|---|
| `TERMII_API_KEY` | required; store as a Sensitive variable. Sent only in the request body, never logged |
| `TERMII_SENDER_ID` | required; the approved sender name |
| `TERMII_CHANNEL` | `dnd` (default) or `generic` |
| `TERMII_BASE_URL` | optional; Termii base URLs are per account (default `https://api.ng.termii.com`) |

- Nigerian networks only deliver from an **approved sender ID**; register it in the Termii dashboard first (takes days).
- Messages are transactional, so the default `dnd` route is used (reaches numbers on Do-Not-Disturb). `generic` is cheaper but is blocked for DND numbers and often for non-approved senders.
- Keep wallet balance on the Termii account; "insufficient balance" is treated as a permanent failure.
- Phone numbers are normalised to `234XXXXXXXXXX` (accepts `0803...`, `234803...`, `+234803...`).
- Network errors, timeouts, 429 and 5xx are retried by the outbox with backoff; other 4xx (invalid number, bad sender, no balance) are dead-lettered immediately (status `FAILED`, visible in `lastError`).
- Production with `NOTIFICATION_PROVIDER=console` and no `DEMO_MODE=true` logs a loud `notification.console_in_production` warning.
- First test with a number you own. The adapter is verified only against an in-memory fake (`tests/fake-termii.ts`) built from Termii's documented request shape; it has **not** been run against the real Termii API.

## Deviations from the spec (and why)

- **Hard-coded 48h in the spec's claim handler** would violate the spec's own Layer A rule; windows come from the pinned profile.
- **T1's SQL is ambiguous** (`amount_kobo` exists in both joined tables); the test qualifies columns with `le.`.
- **T5** checks one COLLECTION transaction per escrow. Transaction idempotency keys are namespaced
  (`COLLECTION:<escrow>:<header key>`) instead of storing the raw header, so two tenants can't collide.
- **Payouts are `PENDING` until the PSP confirms**, not inserted as `SUCCESS` inside the DB transaction;
  `escrow.released` fires only once every payout has settled.
- **Adjudication posts two balanced transactions** (`PAYOUT_HOLDER`, `PAYOUT_PAYER`) rather than one 3-leg entry; totals are identical.
- **Auth was unspecified.** Added tenant API keys, a separate operator key, expiring/revocable HMAC party invitations for the PWA, and named operator sessions on `/ops`.
- **Evidence upload endpoint** wasn't listed; added `POST /v1/escrows/:id/evidence`. Check-in/out require every profile slot.
- **`requires_quote` doesn't block filing** (the spec's own demo claim has no quote); the claim is flagged *quote not provided* for the mediator.
- **Profile flags core v1 can't honour** (`allow_multiple_claims`, `mileage_capture`, `meter_readings`, holder-borne fees, other release triggers) are rejected at load time, per the anti-goal rule.
- **`custom_fields_schema` required fields** are enforced at check-in (where the spec sends them); check-out only type-checks them.

## Not production-ready yet

- WhatsApp and Dojah adapters (interfaces exist; only mocks are implemented). Termii SMS and Paystack are implemented but not yet exercised against live APIs.
- Automatic refund of duplicate payments (flagged for ops; refund via the Paystack dashboard for now).
- Final cash-out ledger leg (settlement clearing → bank) when a transfer settles.
- The operator console uses named accounts; the mediator picker remains only for the public demo and the transitional shared-password fallback.
- Evidence media URLs expire after 15 minutes; general party invitations default to 30 days and can be rotated by the tenant or operator.
- The S3/MinIO object store path is implemented but was not exercised in CI (tests use the local store).
