<!-- live /mcp URL goes here once step-08 is deployed (prompt 8) -->

## Progress so far (Prompt 1 — copy step-07 into step-08)

### What's done
- Copied `src/`, `migrations/`, `db/`, `test/`, `scripts/`, `diagrams/`, `TENANCY.md`, `cloudflare.config.ts`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `package.json`, `package-lock.json`, `.dev.vars.example` from `step-07-multi-tenancy/` into `step-08-semantic-search-pgvector/`. Skipped `README.md` (bootcamp-owned), `NOTES.md`, `node_modules/`, `.cloudflare/`, `.wrangler/`, `.dev.vars`, `.env.local`, screenshots.
- Renamed every live `step-07` reference to `step-08`: Worker name and `compatibilityDate` (`2026-12-26`) in `cloudflare.config.ts`, `name` in `package.json`, the MCP server's own `name` in `src/index.ts`, the migration-script labels in `scripts/migrate-all-tenants.ts`, and the placeholder in `.dev.vars.example`.
- Ran `npm install` (413 packages) and `npm run typecheck` — clean.

### New resources created for step-08 (never reused from step-07)
- **D1 auth database** `learn-mcp-step-08-auth` — UUID `21986579-aae3-4c1d-b49f-4c1b4fc75dd5`. Created with `cf d1 create --name learn-mcp-step-08-auth`, Better Auth schema migration (`migrations/0001_better_auth_schema.sql`) applied both `--local` and remote via `cf d1 migrations apply <id>`. Wired into `cloudflare.config.ts`'s `AUTH_DB.id`.
- **KV namespace** `learn-mcp-step-08-settings` — id `f25f0ef5a1494633abbf3896e6244f8e`. Created with `cf kv namespaces create --title learn-mcp-step-08-settings`. Wired into `SETTINGS_KV.id`.
- **Neon branch `step-08`** — created from `step-07`'s branch in the Neon console, so it starts with all of step 7's schema/data already applied.
- **Hyperdrive config** `learn-mcp-step-08-hyperdrive` — id `e9963aa5936d4bd2989a3cdcf4648f37`, pointed at the `step-08` Neon branch. Created by running (in the learner's own terminal, since `--origin-password` is write-only and the API never returns it):
  ```powershell
  npx cf hyperdrive create --name learn-mcp-step-08-hyperdrive --origin-scheme postgres --origin-host <step-08 branch host> --origin-port 5432 --origin-database neondb --origin-user neondb_owner --origin-password <neon password>
  ```
  Wired into `HYPERDRIVE.id`.
- **Neon branch `step-08-enterprise-acme`** — created in the Neon console from `step-07-enterprise-acme`'s branch (the dedicated-tier company's database from step 7), so it starts with step 7's schema already applied. ✅ branch created by the learner, and its connector-role connection string (`step06_connector`) was provided and written into `.env.local`'s `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE_ACME`.
- **Hyperdrive config for the enterprise-acme branch** — `learn-mcp-step-08-hyperdrive-enterprise-acme`, id `76acd29a86c647a28e476bceedc9b732`, created with `step06_connector` as the origin user (correct from the start — unlike the main `HYPERDRIVE` config, see "Bug found and fixed" below). Wired into `HYPERDRIVE_ENTERPRISE_ACME.id`.
- **Why two Hyperdrive configs:** one per Neon *database*, not per step — `HYPERDRIVE` pools to the shared `step-08` branch (where most companies live under row-level security), `HYPERDRIVE_ENTERPRISE_ACME` pools to Acme's own dedicated database (step 7's enterprise tier). A Worker can't reuse one pool for two different origin databases; a third dedicated-tier company would need its own third `HYPERDRIVE_<COMPANY>` binding.

### Local, git-ignored config files
- `.dev.vars`: `BETTER_AUTH_SECRET` (freshly generated), `DATABASE_URL` (the `step-08` branch, `neondb_owner` role — correct, migrations need DDL rights the connector role doesn't have), and `CONNECTOR_DATABASE_URL` (the `step-08` branch, `step06_connector` role — needed by one specific test; step-07's real `.dev.vars` had this too, just missed in the copy at first).
- `.env.local`: `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` and `..._HYPERDRIVE_ENTERPRISE_ACME` — both now correctly on the `step06_connector` role (see "Bug found and fixed" below).
- `.dev.vars.example` updated to document both new variables, plus a `DATABASE_URL_ORG_ACME_ENTERPRISE` placeholder (the enterprise-acme branch's **owner** connection string — needed once prompt 3's migration actually runs against that branch; not added to the real `.dev.vars` yet, not needed for `npm test`).

### Bug found and fixed: `HYPERDRIVE` was created with the owner role
When creating the main `HYPERDRIVE` Hyperdrive config, `neondb_owner` credentials were used instead of `step06_connector` — exactly the RLS-bypass mistake step-07's own `NOTES.md` (line 50) already documents as a pitfall to avoid. The owner role skips row-level security, so a tenant-isolation test using this binding could pass even with RLS broken.

**How it was caught:** 3 of 41 tests failed after wiring up both Hyperdrive configs; investigating showed an "intruder" row had actually been inserted across tenant boundaries — real evidence RLS wasn't enforced, not a flaky test.
**Fix:** `cf hyperdrive replace` to swap `HYPERDRIVE`'s origin credentials to `step06_connector` (run by the learner — needs the password typed into their own terminal), then `.env.local` updated to match so local test simulation uses the same role production does. Checked for the leaked `intruder@example.com` row directly against the database — 0 rows found, the test's own cleanup had already removed it.

**Confirmed:** full suite green after the fix — `npm test` → 12 test files, 41/41 tests passing. (The "Errors: 9" line vitest still prints is the harmless `pg-cloudflare` pool-teardown race `connector-role.test.ts`'s own comment already calls out — not a test failure.)

### Still pending
- `DATABASE_URL_ORG_ACME_ENTERPRISE` (enterprise-acme branch's owner string) still needs adding to the real `.dev.vars` before prompt 3's migration can run against that branch.
- **⚠️ Reminder (do this once step-08 is fully wrapped up): rotate the `neondb_owner` password on the shared `step-08` branch** — it was pasted into this chat session (and so appears in this session's history/output) while setting up the main `HYPERDRIVE` binding, same exposure pattern step-07's `NOTES.md` already flagged for itself.

### Concept note: `CREATE ROLE step06_connector WITH LOGIN NOBYPASSRLS;`
- `WITH LOGIN` — lets this role actually open a connection (a role without it is group-only, can't connect itself).
- `NOBYPASSRLS` — explicitly denies the `BYPASSRLS` attribute, so this role is *always* subject to row-level security, no exceptions. Most admin/owner-ish roles (like `neondb_owner`) **do** bypass RLS by default — which is exactly what caused the "Bug found and fixed" above: a Hyperdrive binding pointed at the owner role silently skipped RLS instead of erroring. `step06_connector` exists specifically so the server's real runtime traffic can never make that mistake, even if a Hyperdrive config is misconfigured again later.

### Task breakdown files
All 8 of step-08's prompts are broken into small tasks (purpose, instructions, code, manual steps) in `tasks/tasks-step-08-prompt-1.md` through `tasks/tasks-step-08-prompt-8.md`. Prompt 1 (this copy/setup) is in progress; prompts 2–8 (plan retrieval, pgvector migration, embeddings, search tools, admin tool, eval, indexes/deploy) are not started.

### Commands run so far (for reference — none of these were committed; that stays in GitHub Desktop)
```powershell
npx cf d1 create --name learn-mcp-step-08-auth
npx cf d1 migrations apply 21986579-aae3-4c1d-b49f-4c1b4fc75dd5 --local
npx cf d1 migrations apply 21986579-aae3-4c1d-b49f-4c1b4fc75dd5
npx cf kv namespaces create --title learn-mcp-step-08-settings
npx cf hyperdrive create --name learn-mcp-step-08-hyperdrive --origin-scheme postgres --origin-host <host> --origin-port 5432 --origin-database neondb --origin-user neondb_owner --origin-password <password>
```
