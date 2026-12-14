# Kautions: handoff notes (as of 2026-12-14, `main` = 48de214)

For the next agent. Read this, then `README.md` (architecture, API, deployment, retention, Paystack).
The owner is non-technical: explain things in plain language, and **ask before merging anything** (a merge to
`main` deploys production and migrates the live database).

## What exists and is live

Kautions holds caution deposits (first vertical: Nigerian shortlets) and settles damage claims with evidence.
All 8 PRs are merged into `main`; production is live and healthy.

| Piece | Where |
|---|---|
| Repo | github.com/4Buckscodes/kautions (`main`) |
| Production | https://kautions.vercel.app (Vercel project `kautions`, id `prj_GCjXV7gDsKrc9TztU68ymwbBairg`, team `team_EVVwpTVS7thd1NVD0JQGEdaV`), functions in London (`lhr1`), Node 22 |
| Database | Neon Postgres via the Vercel Marketplace (`DATABASE_URL` pooled, `DATABASE_URL_UNPOOLED` for migrations) |
| Evidence storage | Cloudflare R2 bucket `kautions-evidence` (account `800c16fde998301513336c7fca6d8173`), S3 API |
| Public demo | `DEMO_MODE=true`: landing page "Start the demo" → `/demo/:id?k=<signed token>` hub → guest / host / mediator views |
| Ops console | `/ops`, basic auth: user `ops`, password in Vercel env `OPS_BASIC_AUTH_PASSWORD` |
| Payments | **Mock** (`PAYMENT_PROVIDER=mock`, `ALLOW_MOCK_PAYMENTS=true`). Paystack adapter is built but never run against Paystack |
| SMS / KYC | Console logger / mock only |

Stack: Next.js 15 (App Router), TypeScript 5, Drizzle + `pg`, Zod, Vitest 3. 89 tests, all passing
(`npm test`, needs Postgres 16; `TEST_DATABASE_URL`, default `postgres://postgres@localhost:5432/kautions_test`).
No Docker daemon in the cloud sandbox, so start a local Postgres with `initdb` / `pg_ctl` (it stops when the
container is recycled; restart it before running tests).

## Rules that must not be broken

1. **Layer A is vertical-agnostic.** `src/core` and `db/migrations` may not contain words like guest, host,
   room, shortlet or hard-coded hours. A test (`tests/architecture.test.ts`) scans for this. Vertical rules
   live in `profiles/<id>/<version>.json`.
2. **Published profile versions are immutable.** Escrows pin `profile_id` + `profile_version`. Change a rule by
   adding a new version file; the seeder refuses to alter a published one.
3. **Ledger and audit log are append-only** (DB triggers). Every transaction must balance. The audit trail
   holds **no free text**, only ids, amounts, states and digests (`rationale_sha256`, `custom_fields_sha256`).
4. **No external call inside a DB transaction.** Payouts, SMS and webhooks go through the outbox
   (`src/core/outbox`), delivered after the response via Next.js `after()` and the cron routes.
5. **Silence never approves a claim.** Unanswered claims go to mediation (profile schema rejects
   `silence_auto_approves_claim: true`).
6. Money is integer kobo everywhere.

## Next steps, in rough priority order

### A. To take real money (owner's call on timing)
1. **Paystack live path**: set `PAYMENT_PROVIDER=paystack` and `PAYSTACK_SECRET_KEY` (sensitive, test key first),
   remove `ALLOW_MOCK_PAYMENTS`. In the Paystack dashboard set the webhook to
   `https://<domain>/v1/webhooks/psp` and **turn off OTP for transfers**. Users need `bank_code` +
   `account_number` for payouts. The adapter was built from Paystack's OpenAPI spec and tested only against an
   in-memory fake (`tests/fake-paystack.ts`); **run it end to end in Paystack test mode before anything else**.
   The webhook signature header and event names (`charge.success`, `transfer.success|failed|reversed`) are
   not in that spec: verify them. PR #3 (merged, written by another session) changed the signature header
   handling; re-read `src/core/adapters/paystack.ts` `parseWebhook` and confirm against Paystack's docs.
   The paystack.com docs site is blocked from the cloud sandbox; use the PaystackOSS/openapi repo (public) or ask
   the owner to allow the host.
2. **Real SMS (Termii / WhatsApp)**: `INotificationProvider` exists, only the console adapter is implemented.
   Guest and host reach their escrow through **links sent by SMS**, so real users cannot start without this.
3. **Real KYC (Dojah/Youverify)**: interface + mock only. Nothing calls it yet; decide where KYC gates the flow.
4. **Real operator identity**: `/ops` is a shared basic-auth password; the mediator picker is a stand-in and the
   ops API key has no per-person identity (audit `actor_id` is null for ops actions). Add operator accounts.
5. **Custom domain** (currently only `kautions.vercel.app`). Set `APP_BASE_URL` if the domain differs from the
   Vercel production URL (links in SMS use it).
6. **Duplicate payments** (a late payment on a superseded checkout) are booked correctly and flagged to ops but
   refunded manually; automate the refund.
7. **Final cash-out ledger leg** (settlement clearing → bank) is not posted when a transfer settles.
8. Party links never expire; evidence media URLs expire after 15 minutes.

### B. Housekeeping the owner should confirm
1. **Rotate secrets.** `KAUTIONS_OPS_API_KEY`, `DEMO_TENANT_API_KEY` and `OPS_BASIC_AUTH_PASSWORD` were
   generated in a chat session (so appeared in that transcript) and are stored as *readable* Vercel variables.
   Regenerate them and store as Sensitive.
2. **Retention periods** (12 months evidence, 6 years personal data, from `closed_at`) need a lawyer's
   confirmation for Nigerian law before real customer data goes in. Config: `RETENTION_EVIDENCE_MONTHS`,
   `RETENTION_PERSONAL_DATA_YEARS`, optional per-profile `retention` block.
3. **Previews share the production database.** `MIGRATE_ON_PREVIEW=false` stops previews migrating, but
   previews still read/write prod data. Enable Neon preview branching in the Neon integration, or keep previews
   login-protected (they are) and avoid using them for real data.
4. **Demo data lives in the production database.** Escrows can't be deleted (append-only ledger), so the demo
   adds permanent rows (capped by `DEMO_DAILY_LIMIT`=100/day; retention trims them eventually). Cleaner option:
   run the public demo against its own Neon branch/database. The owner said deletion isn't needed, so this is optional.
5. Optional R2 **bucket lock rule**: keep its retention ≤ 12 months or retention deletes will be blocked. The
   build logs `object store delete OK` (verified on production) or a WARNING if that breaks.
6. Stale git branches on GitHub: `claude/mvp1-build`, `claude/paystack-adapter`, `claude/project-thread-1obvbu`,
   `claude/project-thread-ar00as`, `claude/vercel-neon-r2`, `claude/public-demo`, `claude/data-retention`,
   `claude/log-delete-check`. The sandbox cannot delete remote branches (403); the owner can click
   "Delete branch" on the merged PRs.

### C. Not yet verified (do these early)
- The **Vercel cron jobs have not been seen to run**. Schedules: `/api/cron/retention` 03:00 UTC,
  `/api/cron/sweeps` 05:00 UTC (daily so they work on the Hobby plan; use `*/5 * * * *` for sweeps on Pro).
  Check Vercel's cron logs; both need `CRON_SECRET`.
- A full **evidence upload / check-in through the deployed site** (only the build-time R2 round trip and local
  browser runs were done). Run the demo flow once on `kautions.vercel.app` and watch for errors.
- That `kautions.vercel.app` loads for a **logged-out** visitor (Deployment Protection was switched to
  "production URLs and all previews" so production should be public; it was only checked via an authenticated
  fetch tool). Test in a private window.
- Retention against real aged data: everything was tested with injected clocks (`runRetention({ now })`).

### D. Known gaps in retention (by design, say so to the owner)
Subject records (property title/city, reused across stays) are not removed; users who never had an escrow are
not anonymised; audit entries written before the retention change keep their original text (demo data only).

## Where things are

```
profiles/short_stay_ng/1.0.0.json   vertical rules (Layer B)
db/migrations/0001_core, 0002_async_payments, 0003_retention.sql
src/core/            escrow/ claims/ disputes/ ledger/ audit/ outbox/ evidence/ payments/ retention/
                     timers/ adapters/ (payment, paystack, notification, kyc) http/ (router, auth, idempotency)
src/app/             /v1 API mount, /e/[id] guest+host PWA, /ops console, /demo, /mock-checkout, /api/cron/*
src/components/case-file.tsx        shared mediator case file (ops + demo)
scripts/vercel-build.ts             production build: migrate under advisory lock, seed profiles, R2 self-test
tests/                              acceptance (spec T1-T5), lifecycle, paystack, retention, architecture, units
vercel.json                         region lhr1 + two cron jobs
```

Env vars set in Vercel (names only; values via the Vercel dashboard): `PAYMENT_PROVIDER`, `ALLOW_MOCK_PAYMENTS`,
`NOTIFICATION_PROVIDER`, `KYC_PROVIDER`, `OBJECT_STORE`, `S3_*` (endpoint, bucket, region, keys),
`MAX_EVIDENCE_BYTES`, `RUN_WORKER_IN_PROCESS`, `SEED_DEMO_DATA`, `MIGRATE_ON_PREVIEW`, `DEMO_MODE`,
`DEMO_DAILY_LIMIT`, `OPS_BASIC_AUTH_USER/PASSWORD`, `APP_SECRET`, `CRON_SECRET`, `KAUTIONS_OPS_API_KEY`,
`DEMO_TENANT_API_KEY`, `LOG_LEVEL`, plus Neon's `DATABASE_URL*` / `POSTGRES_*`. See `.env.example`.

## Working-environment gotchas

- `gh` GraphQL is blocked: use `gh api` REST (`gh api repos/.../pulls`, `.../pulls/N/merge -f sha=<head>`).
  Always pin the merge to the tested commit with `-f sha=`.
- Remote branch deletion is blocked (403). Opening PRs and merging work, but merging may need the user's approval.
- A fresh clone fetches only `main`; add `git config --add remote.origin.fetch '+refs/heads/<branch>:refs/remotes/origin/<branch>'`
  after pushing a branch, or the stop hook reports it "unpushed" (it is pushed).
- Before merging, wait for the Vercel preview to be READY ("unstable" = preview still building). Production builds
  apply migrations to the live database.
- Vercel and Neon are reachable through the connected Vercel tools; Supabase was **not** used (decided on Neon + R2).
- Vitest must stay on v3 and `engines.node` below 23, otherwise Vercel picks Node 26 and installs break.
- Don't use `sleep` to wait in the sandbox; use a scheduled reminder or poll the Vercel tools.
