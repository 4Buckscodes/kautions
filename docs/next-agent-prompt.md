# Prompt for the next agent: finish Kautions after the design release

Paste everything below the line into a new agent session on the `4Buckscodes/kautions` repository.

---

You are continuing work on **Kautions**, a caution-deposit custody and dispute product (Next.js 15, React 19, Postgres on Neon, evidence in Cloudflare R2, deployed on Vercel project `kautions`). The approved UI/UX design was built into the app and merged to `main` in PR #18 and is live at https://kautions.vercel.app. Your job is the work that was left over, in the order below. Read `docs/design-handoff.md` and `design/README.md` first: they say where each designed screen lives in the code and how the design files relate to the live design artifacts.

## Ground rules

- **Start from the latest `main`.** Other work lands there in parallel (operator accounts, job-run logging; migrations 0004 and 0005 exist, so yours start at 0006). Fetch, branch from `origin/main`, and re-open `/ops` after merging: the operator-auth work may have changed those screens.
- **Develop on a branch named `claude/<topic>`, push it, and open one pull request per task.** Don't push to `main`. Merge only after CI passes (typecheck, tests, production build), and only when the user has asked you to merge.
- **Money is integer kobo everywhere.** Format it only through `formatMoney` / `Money` in `src/components/kautions.tsx`. Never write "₦" by hand.
- **Party-facing words come from the profile lexicon** (`profiles/short_stay_ng/1.0.0.json`). Do not hard-code "Host" or "Guest" in new code.
- **Use the design system, don't restyle.** Tokens are in `src/app/kautions-tokens.css`, component styles in `src/app/kautions-components.css` (both identical to `design/system/`). New UI uses existing classes and components. If you need a new component, add it to the design system first (see task 6), then port it.
- **Never weaken an invariant.** Read `README.md` ("Guarantees") and `tests/architecture.test.ts`: core code carries no vertical terms, evidence is write-once, silence never approves a claim, no external calls inside DB transactions.
- **Do not touch secrets.** Vercel env vars of type "sensitive" can't be read back. If a task needs a new env var, add it to `.env.example` and tell the user to set it; don't invent values.
- **Verify before you say it's done.** Run `npx tsc --noEmit`, `npx vitest run` (needs `TEST_DATABASE_URL`, Postgres 16) and `npx next build`. For UI, run the app locally with `DEMO_MODE=true`, create escrows at each stage through the API (see how `scripts/demo.ts` does it), and screenshot every affected screen at 390px (party screens) and 1440px (`/ops`) with Playwright. Look at the screenshots. Report what you checked and what you could not.
- **Confirm assumptions, don't stop for them.** Where this prompt gives a default decision, implement it and list it in your report. Only stop and ask if a task would need credentials, cost money, or delete something.

## Tasks, in priority order

### 1. Link-check code (design D: "Same code as in your SMS? Then this page is genuine.")

**Why:** a stranger who gets an SMS from an unknown brand must be able to tell the page is real. This is the main trust feature on the guest's first screen.

**How:**
- Add `linkCode(escrowId, userId)` to `src/core/access.ts`: an HMAC of `linkcode:<escrowId>:<userId>` with `APP_SECRET`, turned into 6 characters from an unambiguous alphabet (no 0/O/1/I), shown as `K7·42Q`. It is deterministic, so **no migration or stored state**.
- Show it on the guest's first screen (`src/app/e/[id]/page.tsx`, payer, state `CREATED`) in the existing neutral `Banner` slot the design uses: title "Same code as in your SMS?", the code as `aside`, body "Then this page is genuine." It must also appear on the other party screens' header area only if it fits without crowding; default is the first screen only.
- Return `link_code` next to each party link in the tenant/ops escrow response (`src/core/escrow/queries.ts`, the `links` object), so integrators put it in the SMS they send. Document it in the README API table.
- Include the code in every SMS Kautions itself sends that contains a link (`Messages.claimFiled` in `src/core/claims/service.ts` and any other template with a link). Keep each SMS under 160 characters where it was before.
- Tests: the code is stable for the same inputs, differs per user and per escrow, uses only the allowed alphabet, and the SMS text contains it.

**Done when:** the first screen shows the code, the API returns it, claim SMS text contains it, and tests cover all three.

### 2. Property photo on the guest's first screen

**Why:** design D opens on the real property photo; today it shows only a host card.

**How:** no migration needed. Accept an optional `photo_url` in the subject's `attributes_json` (set by the tenant). Validate it server-side as an `https://` URL on a host you allow (add an `ALLOWED_PHOTO_HOSTS` list to `.env.example`; default to refusing anything else). Render it as a full-width image at the top of the first screen, 248px tall, with the app bar overlaid (the design's `AppBar variant="overlay"`: port it to `kautions.tsx` if it isn't there). Use `next/image` or a plain `<img>` with explicit width/height so the page doesn't shift. If there is no photo, keep today's layout. The seeded demo subject should get a photo so the demo shows it (use an image you are allowed to use; if you can't source one, leave the demo without a photo and say so).

**Done when:** a subject with `photo_url` shows the photo, one without looks as it does now, and a non-allowed host is ignored with a test.

### 3. Guests see the check-in record (product decision, default: yes)

**Why:** the design promises "you get a sealed copy" and the guest screens say photos are sealed, but a guest can only see check-in photos once a claim exists. Showing them after check-in makes the promise true and protects the guest.

**Default decision:** after the host records check-in, the guest sees a read-only "Check-in record" section on their escrow page: the five areas, each photo with its seal, the keycard count and any pre-existing defects, with a link or tab pattern matching `EvidenceTabs`. The guest cannot upload or edit.

**How:** check what `getEscrowGraph` returns to a `party` actor (`src/core/escrow/queries.ts`): evidence for the payer may be filtered by phase; extend it narrowly (check-in evidence only, only after the inspection exists; never another party's private data or phone numbers). Add a test that the payer sees check-in evidence after check-in and that a different escrow's party cannot. Reuse `EvidenceTabs`.

**Done when:** after the host's check-in, the guest sees the record; tests prove the access boundary.

### 4. Offline-safe fonts and the render-blocking font import

**Why:** the product is offline-first (service worker, queued evidence), but fonts come from Google at runtime via `@import` in `src/app/kautions-components.css`. Offline, hosts get a different font, and the `@import` blocks first paint.

**How:** use `next/font/google` for Geist and Geist Mono in `src/app/layout.tsx` (fonts are downloaded at build time and self-hosted), expose them as `--font-sans` / `--font-mono` fallbacks consistent with `tokens.css`, and delete the `@import` line from `kautions-components.css`. Add the font files to the service worker's precache list in `public/sw.js` if the font URLs are stable, or confirm they are cached on first load. Keep `design/system/` in step (see task 6).

**Done when:** no request to `fonts.googleapis.com` at runtime, text renders in Geist with the network off after one visit, and Lighthouse or a Playwright trace shows no render-blocking font CSS.

### 5. Database-driver warning

**Why:** Vercel logs a `pg` warning about `sslmode` aliases on every cold start.

**How:** in `src/core/db/client.ts`, normalise the connection string before creating the pool: if `sslmode` is `prefer`, `require` or `verify-ca` and `uselibpqcompat` is absent, set `sslmode=verify-full` (this is what `pg` already does today, so behaviour doesn't change). Don't read or change Vercel env values. Add a unit test for the normaliser.

**Done when:** the normaliser has tests and the warning no longer appears locally with such a URL.

### 6. Design-system follow-ups

- **Select component.** The console's mediator dropdown and the claim form's reason picker are native `<select>`s styled by tokens. Add a `Select` to `design/system/components/bundle.js` and `bundle.css` (native `<select>` inside the `Field` box pattern, same label/hint/error behaviour), plus `components/Select/README.md`, `preview.html`, and `index.d.ts`. Port it to `src/components/kautions.tsx` and use it in `claim-form.tsx` and `adjudication-form.tsx`.
- **Keep three things identical:** `design/system/components/bundle.css` ↔ `src/app/kautions-components.css`; `design/system/tokens.css` ↔ `src/app/kautions-tokens.css`; `design/system/components/bundle.js` ↔ `src/components/kautions.tsx`. Any edit to one needs the other two.
- **Contrast.** If you change any colour token, re-check every text/background pair named in `design/system/README.md` in both themes (4.5:1 text, 3:1 marks). `design/system/tokens.json` is the source of truth; regenerate `tokens.css` from it.
- **Live design artifacts.** The design system and canvas live as private claude.ai artifacts (`design/README.md` has the links). If your session has the artifact tools, publish your design-system changes there too (index file last) and re-copy the four files onto the canvas. If it doesn't, say clearly in your report that `design/` is now ahead of the artifacts.

### 7. Quality checks no one has run yet

- **Accessibility audit.** Add `@axe-core/playwright` as a dev dependency and run it against every party screen (dark theme), the landing page and `/ops` (light), at 390px and 1440px. Fix every serious or critical violation. Keyboard-walk the recorder, claim form, respond form and adjudication form with Playwright (Tab and Enter only) and fix focus order and focus visibility.
- **Slow network and small phone.** In Playwright, emulate a low-end Android viewport (360×640) with network throttled to slow 3G, load the guest first screen and the recorder, and report time to content. Note anything over 3 seconds. A real-device test in sunlight is something only the user can do: say so.
- **Add a regression check.** A small Playwright test (not run in CI by default is fine) that loads each stage's screen from the demo and checks for no console errors and no horizontal overflow at 390px.

### 8. Housekeeping (list, don't delete)

List remote branches whose pull requests are merged (`gh api repos/4Buckscodes/kautions/branches` and the pulls list) and put the list in your report for the user. **Do not delete branches yourself.**

## Out of scope

Real payments and SMS providers (the Paystack adapter exists; switching `PAYMENT_PROVIDER` and wiring a real SMS provider needs the user's credentials and a compliance decision), a second vertical profile, and translations. If you find yourself needing any of them, stop and say what you'd need.

## What to report back

One message with: the pull requests you opened (links) and their CI status; for each task, done or not, with the screenshots or test names that prove it; the default decisions you applied (task 1's code format, task 2's allowed-host rule, task 3's guest visibility); anything you could not verify; and the branch list from task 8. If you hit something that contradicts this prompt, trust the code and say what differed.
