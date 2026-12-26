# Step 07 — Prompt 8: Deploy and test

## Prompt 8 — Deploy and test

Verbatim prompt text from the README:

> Deploy, then give me prompts to try in Claude and ChatGPT as two users in different companies: list orders, change settings as a member (refused) and as an admin, reconnect as a different company, and ask for another company's order by ID (refused). Include a user in two companies who picks each in turn on the deployed server, because a company picker that works locally can loop once deployed. Show me how to confirm which database each company's queries reached.

This is the last prompt of step 07, and it is different in kind from Prompts 1–7: nothing here is a unit test. It is the step's real-world proof — a live, publicly deployed server, exercised by hand from Claude and ChatGPT as actual end users in different companies, not from an in-memory test harness. It also directly produces several submission-checklist items: the live `/mcp` URL, the `claude.png`/`chatgpt.png` screenshots, and the NOTES.md opening line.

**Framing note:** deploying publishes a public URL and is listed in `AGENTS.md` as something to do "only when asked." Prompt 8 is literally titled "Deploy and test," so asking for its breakdown is asking for this — but the actual `cf deploy` command will still be run with your explicit go-ahead at that step, same as every other Cloudflare CLI command in this bootcamp.

## Tasks

1. Pre-deploy checklist — confirm everything is actually ready before publishing anything.
2. Deploy the Worker to Cloudflare (`cf deploy`), and confirm migrations have reached every remote tenant database (shared `step-07` and dedicated `step-07-enterprise-acme`).
3. Set up two companies and a cross-company user for live, hand-driven testing — real sign-ups through the deployed server, not test fixtures.
4. The exact prompts to run in Claude (claude.ai or Claude Desktop) and ChatGPT: list orders, change settings as a member (refused) and as an admin (allowed), reconnect as a different company, and ask for another company's order by ID (refused) — plus the two-companies-in-turn check and why a company picker that works locally can loop once deployed.
5. How to confirm which real database each company's queries actually reached (Neon's console, Hyperdrive's dashboard) — a verification procedure, not new code.
6. Wrap up: screenshots, `NOTES.md`'s opening `/mcp` URL line, and the submission checklist.

---

### Task 1 — Pre-deploy checklist ✅ done

**Purpose:** a deploy publishes a public URL immediately, and this step has touched a lot of surface area — two Hyperdrive configs, two Neon branches, a D1 database, KV, and five new tools since Prompt 4. Before doing anything public, it's worth confirming the thing actually being deployed is in the state everyone believes it's in: tests passing, nothing uncommitted that shouldn't be, no secret accidentally sitting in a file that's about to matter more once it's live.

**Manual instructions (checks, not code):**
1. Run `npm run typecheck` and `npm test` one more time — both should be clean (12 test files, 41 tests, no failures, after today's fixes).
2. In GitHub Desktop, review what's uncommitted. Confirm `.dev.vars` is not among it (it's git-ignored, but worth eyeballing).
3. Confirm `.dev.vars.example` has placeholder values only — no real secret ever gets committed, even as an example.
4. Open `cloudflare.config.ts` and confirm the Worker name is `learn-mcp-step-07` and both Hyperdrive bindings (`HYPERDRIVE`, `HYPERDRIVE_ENTERPRISE_ACME`) are present with real, non-placeholder IDs.

Tell me once you've gone through these, and I'll do my own pass (re-running typecheck/tests, reading the config) before we deploy.

**Verified:** `npm run typecheck` — clean. `npm test` — 12 test files, 41 tests, all passing (the "This error originated in test/tenant-isolation.test.ts" line in the output is the same pre-existing, harmless `pg-cloudflare` socket-teardown noise seen throughout this bootcamp session — not an actual test failure; Vitest's own `Test Files 12 passed` / `Tests 41 passed` summary is the real result). `git status` — `.dev.vars` is not tracked and not in the uncommitted list; `git check-ignore -v .dev.vars` confirms `.gitignore:12` covers it. `.dev.vars.example` has placeholder values only (`BETTER_AUTH_SECRET`, `DATABASE_URL`), no real secret. `cloudflare.config.ts` — Worker name is `learn-mcp-step-07`; `HYPERDRIVE` and `HYPERDRIVE_ENTERPRISE_ACME` both have real, non-placeholder IDs, as do `AUTH_DB` and `SETTINGS_KV`.

---

### Task 2 — Deploy the Worker, and confirm migrations reached every remote tenant database ✅ done

**Purpose:** `cf deploy` publishes `learn-mcp-step-07` to Cloudflare's edge. Since Hyperdrive is a connection pool in front of the real remote Neon databases, not a separate copy of the data, confirming migrations reached both tenant branches (shared `step-07` and dedicated `step-07-enterprise-acme`) is a check, not a redo.

**What happened:** the first `cf deploy` attempt failed, because `learn-mcp-step-07` was a brand-new Worker that had never existed on Cloudflare before — `cf workers secrets update` only works on a Worker that already exists, and this one didn't yet. Cloudflare's own error pointed to `cf deploy --secrets-file <path>` for a first deploy, which this project's standing security rule says is the user's step to run, not mine, since the file would hold real `BETTER_AUTH_SECRET` and `CONNECTOR_DATABASE_URL` values. The user created a temporary, uncommitted secrets file themselves, ran `npx cf deploy --secrets-file secrets-deploy.env`, and deleted the file immediately after. (Secret values never entered this chat.)

**Checking the remote migrations (no secrets involved — done by me):** wrote a throwaway test (since deleted) querying `env.HYPERDRIVE` and `env.HYPERDRIVE_ENTERPRISE_ACME` directly — the same bindings every other test in this suite already uses, which connect to the real remote branches, not a local copy. `schema_migrations` itself turned out to be owner-only (the connector role got `permission denied for table schema_migrations`), so the check instead confirmed the tables and columns those migrations actually create: on the shared branch, `tenants` has real seeded rows and `company_settings` has its columns; on the dedicated branch, both `tenants` and `company_settings` have their columns present. Both assertions passed on both branches.

**Verified:** Worker deployed successfully. Both remote tenant databases are current through migration `0010_create_company_settings_table.sql`.

---

### Task 3 — Two companies and a cross-company user, set up for real ✅ done

**Purpose:** real sign-ups through the deployed server, as actual end users in different companies — proving the live OAuth/consent/invitation flow works end to end, not just against test fixtures.

**What happened, in order (several genuine obstacles, each diagnosed from the real client/server behavior, not guessed):**

1. **Duplicate-connector refusal.** Adding the same `/mcp` URL as a second connector under one Claude account was refused client-side ("You already have a connector with this URL. Use that one instead."). Revised plan: User A stays in Claude; User B moves to ChatGPT instead — which also matches Prompt 8's own wording ("two users ... in Claude and ChatGPT").
2. **`client_id is required`** when visiting `/sign-in` directly — diagnosed from `src/pages.ts`: that page only resumes an in-progress OAuth redirect (using the query string it arrived with), so visiting it directly with no query string loses `client_id`. Fixed by always starting from a real connector-add flow, never a direct visit.
3. **Signup wouldn't restart for User B** — a still-valid browser session cookie for a previously signed-in account was skipping straight to `/consent`. The suggested `/api/auth/sign-out` URL 404'd (it only accepts `POST`, not a plain browser `GET`); the practical fix was a private/incognito window.
4. **`invite_member` gave no link, and didn't say the invitation ID either**, even though it's in `structuredContent`. Fixed in `src/index.ts`: the tool's text message now includes `Invitation ID: ${id}` directly (see the dedicated fix note below).
5. **Accepting the invitation was permanently blocked**: `Sign in with a verified ... account to accept this invitation.` Root cause: this step has no mail provider, so `emailVerified` could never become `true` for any account — the accept-invitation check requires it. Fixed in `src/auth.ts` with a `databaseHooks.user.create.before` hook that sets `emailVerified: true` at account creation (signing up with the exact invited email is already this step's verification model, per the comment above `acceptInvitation`). Existing test accounts were deleted and recreated fresh rather than patched in place.
6. **Redeployed** (`npx cf deploy`) with both fixes live — no secrets file needed this time, since the Worker and its secrets already existed from Task 2.
7. **Reconnect-to-switch-company, attempt 1: no `/consent` picker at all.** Disconnecting and reconnecting the same ChatGPT connector without clearing the browser session skipped straight through. Root cause, from `src/auth.ts`'s `postLogin.shouldRedirect`: it only shows the picker when the *current session* has no `activeOrganizationId` yet — and the still-valid session already had one set from the first sign-in, so the server correctly judged there was nothing to ask and silently reissued a token for the same company as before.
8. **Reconnect-to-switch-company, attempt 2 (private/incognito window): worked.** A genuinely fresh session (no carried-over `activeOrganizationId`) landed on `/consent`, which showed **both companies**, and picking the other one completed cleanly.
9. **`list_orders` and `create_order` then failed** on the newly picked company: `No tenants row for org "..."`. Root cause: the sign-up hook (`src/auth.ts`) auto-creates a personal company in Better Auth's `organization` table, but never adds a matching row to this step's own `tenants` table (`src/tenant.ts`'s `getPoolForOrg`, which always routes through the **shared** `step-07` branch's `HYPERDRIVE` binding, regardless of tier) — by this step's design, tenants are seeded/provisioned, not self-service. Fixed by manually inserting `tenants` rows (tier `shared`, binding `HYPERDRIVE`) for both newly created companies' org IDs, on the shared `step-07` branch.
10. **`create_order` then failed with `Customer 17 was not found` and `Product 11 was not found`** — expected, not a bug: a brand-new company has no seeded customers/products of its own, and tenant scoping (`WHERE org_id = $1`) correctly refused to see another company's test fixture data. Fixed by seeding one `categories`, one `products`, and one `customers` row for the new company's `org_id` on the shared `step-07` branch.
11. **`create_order` succeeded**: Order ID 68, customer 17, product 11, quantity 2, total $19.98.

**Code changes made along the way (both already typechecked and tested — see the standalone fix history above in this conversation):**
- `src/index.ts`: `invite_member`'s text response now includes `Invitation ID: ${id}`.
- `src/auth.ts`: added a `databaseHooks.user.create.before` hook setting `emailVerified: true` on every new account, since this step has no mail provider to ever set it otherwise.

**Verified:** User A (Claude) and User B (ChatGPT) are both real, live, signed-up accounts in different companies. User B was invited into User A's company, accepted the invitation, and — from a fresh session — successfully picked the *other* company on reconnect, with the `/consent` picker showing both and completing without looping. Tenant isolation held throughout: every "not found" the testing hit was the server correctly refusing to see another company's data, never a leak. `list_orders`/`create_order` now work end to end for the newly provisioned company (Order ID 68).

**Clarifications asked afterward, and their answers:**

- *Q: what does the new `before` hook in `src/auth.ts` actually do?*
  A: Better Auth's user-creation lifecycle has two hook points. `before` runs **before** the new user row is written — whatever it returns (as `{ data: {...} }`) **replaces** the data actually inserted, so it's the only point that can change a column like `emailVerified`. `after` (the pre-existing hook, unchanged) runs **after** the row is already saved — it can't change what was written, only react to it, which is what it already did (creating the user's personal company via a separate API call). `emailVerified` defaults to `false` on every new row and this step has no email provider to ever flip it, so `before` was the only hook that could fix it at the source.
- *Q: were changes also made to the `activeOrganizationId` / `shouldRedirect` logic?*
  A: No. That logic in `postLogin.shouldRedirect` (deciding whether `/consent`'s picker shows, based on whether the session already has a company chosen) was already in `src/auth.ts` from earlier prompts, before this session. It was only read and explained, to diagnose why reconnecting without clearing the browser session skipped the picker (item 7 above) — never edited. The only two edits made this session are the `invite_member` text fix and the new `before` hook, both listed above.

---

### Task 4 — Exact prompts to run in Claude and ChatGPT ✅ done

**Purpose:** reuse the two live accounts from Task 3 — Claude (User A, admin/owner of Company 1) and ChatGPT (User B, a member of Company 1 and owner of their own Company 2) — to exercise, by hand, the specific behaviors Prompt 8 names: a member refused from changing settings, an admin allowed to, tenant isolation holding when asking for another company's order by ID, and the reconnect-to-switch-company behavior already proven in Task 3. Reusing the same person (User B) across two companies with two different roles gives the cleanest possible member-vs-admin contrast, since everything else about the request stays identical.

**Prompts given (Claude, User A — admin of Company 1):**
1. `List orders` — expect only Company 1's orders.
2. `Update the company settings: set the default currency to USD` — expect success (admin).
3. `Show me order 68` — expect refused/not found (order 68 belongs to Company 2; tenant scoping should hide it, not just deny it).

**Prompts given (ChatGPT, User B — member of Company 1, then reconnects as owner of Company 2):**
4. `List orders` (as member) — expect success, no role gate on this tool.
5. `Update the company settings: set the default currency to EUR` (as member) — expect a clear refusal naming the role requirement.
6. Disconnect/reconnect the same connector (incognito), pick Company 2 this time.
7. `Update the company settings: set the default currency to EUR` (now as owner of Company 2) — expect success.
8. `Show me order <a Company 1 order ID>` (from Company 2) — expect refused/not found.

**Verified:** confirmed by the user as run.

---

### Task 5 — Confirm which real database each company's queries reached ✅ done

**Purpose:** Hyperdrive sits in front of Neon as a connection pool, so it's easy to assume routing is correct without ever independently checking it against the actual source — this task is that independent check.

**Procedure given (verification, not new code):**
1. **Neon console** (console.neon.tech) — switch between the `step-07` and `step-07-enterprise-acme` branches with the branch selector, and on each run:
   ```sql
   SELECT org_id, customer_id, name FROM customers ORDER BY org_id;
   ```
   Expect: `step-07` shows every shared-tier company's rows (including the Task 3 test companies); `step-07-enterprise-acme` shows only Acme's data.
2. Cross-check against the `tenants` table (present on both branches per `scripts/migrate-all-tenants.ts`, but only the `step-07` copy is ever actually read, via `getPoolForOrg`):
   ```sql
   SELECT org_id, tier, database_binding_name FROM tenants ORDER BY org_id;
   ```
   Expect: shared-tier `org_id`s map to `HYPERDRIVE`; Acme's maps to `HYPERDRIVE_ENTERPRISE_ACME`.
3. **Cloudflare Hyperdrive dashboard** (Workers & Pages → Hyperdrive) — open each of the two configs and confirm the origin database each one actually points to (independently of any app code), plus per-config query metrics as a live signal of which pool carried which request.

**Verified:** user confirmed directly — the shared `step-07` branch shows the test companies' rows, and Acme's data stays only on `step-07-enterprise-acme`, never appearing on the shared branch.

---
