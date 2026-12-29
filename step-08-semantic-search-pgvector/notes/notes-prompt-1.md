# Prompt 1 — copy step-07 into step-08: code changes, purpose, and meaning

Prompt 1 copied the whole step-07 server into a fresh `step-08-semantic-search-pgvector`
folder, renamed every reference, and created step-08's own cloud resources —
never reusing step-07's.

---

## Copying and renaming

**Purpose:** every step in this bootcamp is self-contained and deploys as its
own Worker, so step-07 stays live and gradeable while step-08 is built on top
of a copy of it.

**What was copied:** `src/`, `migrations/`, `db/`, `test/`, `scripts/`,
`diagrams/`, `TENANCY.md`, `cloudflare.config.ts`, `tsconfig.json`,
`vite.config.ts`, `vitest.config.ts`, `package.json`, `package-lock.json`,
`.dev.vars.example`.

**What was deliberately skipped:** `README.md` (bootcamp-owned — never
edited), `NOTES.md`, `node_modules/`, `.cloudflare/`, `.wrangler/`,
`.dev.vars`, `.env.local`, screenshots. The skipped ones are either
regenerated (`node_modules`, `.cloudflare`), machine/account-specific secrets
that must never be copied between steps (`.dev.vars`, `.env.local`), or files
that start fresh per step (`NOTES.md`, screenshots).

**Renames — every live `step-07` reference became `step-08`:**
- `cloudflare.config.ts`: `name: "learn-mcp-step-08"`, `compatibilityDate: "2026-12-26"`
- `package.json`: `"name": "learn-mcp-step-08"`
- `src/index.ts`: `McpServer({ name: "learn-mcp-step-08", version: "0.1.0" })`
- `scripts/migrate-all-tenants.ts`: the `TENANT_DATABASES` labels (`step-08`,
  `step-08-enterprise-acme`) — the `envVar` names themselves
  (`DATABASE_URL`, `DATABASE_URL_ORG_ACME_ENTERPRISE`) stayed the same
- `.dev.vars.example`: placeholder updated to the step-08 branch

**Why the Worker name matters:** `cloudflare.config.ts`'s `name` becomes the
deployed Worker's name (`learn-mcp-step-08`), so it's served at its own URL,
completely separate from `learn-mcp-step-07`.

---

## New Cloudflare resources created (never reused from step-07)

Each step needs its **own** copy of every resource — sharing one across steps
would mean a later step's migration or test could corrupt an earlier step's
data while it's still being graded.

| Resource | Created with | Wired into |
|---|---|---|
| D1 auth database `learn-mcp-step-08-auth` | `cf d1 create --name learn-mcp-step-08-auth` | `AUTH_DB.id` |
| KV namespace `learn-mcp-step-08-settings` | `cf kv namespaces create --title learn-mcp-step-08-settings` | `SETTINGS_KV.id` |
| Neon branch `step-08` | created in the Neon console, branched from `step-07` (so it starts with all of step 7's schema/data) | `DATABASE_URL` / `HYPERDRIVE` |
| Hyperdrive config `learn-mcp-step-08-hyperdrive` | `cf hyperdrive create --name ... --origin-user step06_connector --origin-password <password>` | `HYPERDRIVE.id` |
| Neon branch `step-08-enterprise-acme` | branched from `step-07-enterprise-acme` (the dedicated-tier company's own database) | `DATABASE_URL_ORG_ACME_ENTERPRISE` / `HYPERDRIVE_ENTERPRISE_ACME` |
| Hyperdrive config `learn-mcp-step-08-hyperdrive-enterprise-acme` | same pattern, pointed at the enterprise-acme branch | `HYPERDRIVE_ENTERPRISE_ACME.id` |

**Why two Hyperdrive configs, not one:** a Hyperdrive config pools to exactly
one Postgres *database*, not one step. `HYPERDRIVE` pools to the shared
`step-08` branch where most companies live (under row-level security);
`HYPERDRIVE_ENTERPRISE_ACME` pools to Acme's own dedicated database (the
enterprise tier from step 7). A Worker can't reuse one pool for two different
origin databases — a third dedicated-tier company would need its own third
`HYPERDRIVE_<COMPANY>` binding.

**`cf d1 create --name ...` / `cf kv namespaces create --title ...`:** the
flag-based syntax the installed `cf` CLI (v1.3.0) actually expects — note
`namespaces` is plural and the command is `cf kv`, not `cf kv namespace`.

---

## Local, git-ignored config files

**`.dev.vars`** (read by `cf dev` locally):
- `BETTER_AUTH_SECRET` — freshly generated, never reused across steps.
- `DATABASE_URL` — the step-08 branch, `neondb_owner` role. Correct for this
  var specifically: migrations need DDL rights (`CREATE TABLE`, `ALTER TABLE`)
  that the connector role doesn't have.
- `CONNECTOR_DATABASE_URL` — the step-08 branch, `step06_connector` role.
  Needed by one specific test (`test/connector-role.test.ts`) that checks the
  connector role really can't bypass RLS.

**`.env.local`** (Cloudflare's own convention, separate from `.dev.vars`,
specifically for simulating a Hyperdrive binding locally):
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE_ACME`

Both must use the `step06_connector` role — see the bug below for why that
matters.

**Why two separate files for secrets:** `.dev.vars` is read by `cf dev` and by
the project's own scripts (via `tsx --env-file=.dev.vars`) for anything the
*code* reads directly as a plain secret (`env.BETTER_AUTH_SECRET`,
`env.CONNECTOR_DATABASE_URL`). `.env.local` exists purely so `cf dev` can
simulate what a Hyperdrive *binding* (`env.HYPERDRIVE.connectionString`) would
return in production, without actually needing a live Hyperdrive config
during local development.

---

## Bug found and fixed: `HYPERDRIVE` created with the owner role

**What happened:** the main `HYPERDRIVE` config was first created with
`neondb_owner` credentials instead of `step06_connector` — exactly the
RLS-bypass mistake step-07's own `NOTES.md` had already documented and warned
against repeating.

**Why it matters:** Neon's owner role has the `BYPASSRLS` attribute, which
skips row-level security entirely, no exceptions — even on tables with
`FORCE ROW LEVEL SECURITY` (see `rls-notes.md` for why `FORCE` doesn't help
here: it only cancels the *default owner exemption*, not an explicit
`BYPASSRLS` attribute, which is a separate, stronger mechanism).

**How it was caught:** 3 of 41 tests failed once both Hyperdrive bindings were
wired up. Two of the failures were in `tenant-isolation.test.ts` and looked at
first like leftover test data — but a direct query for the "intruder" row
found zero rows, ruling that out and pointing to a live RLS bypass instead.

**The fix:**
```powershell
cf hyperdrive replace <hyperdrive-id> --origin-user step06_connector --origin-password <connector password>
```
Run by the learner in their own terminal (the password is write-only — the
Cloudflare API never returns it, so this command can't be run on the
learner's behalf). `.env.local`'s `HYPERDRIVE` line was then updated to the
same role, so local test simulation matches what production actually
connects as.

**Confirmed:** `npm test` → 41/41 tests passing after the fix. (A separate
"Errors: 9" line vitest prints is a harmless `pg-cloudflare` connection
teardown race, explicitly called out in `connector-role.test.ts`'s own
comment — not a real failure.)

---

## Outstanding from this prompt

- Rotate the `neondb_owner` password on the shared `step-08` Neon branch once
  step-08 is fully wrapped up — it was pasted into this chat session while
  setting up the (initially wrong) `HYPERDRIVE` binding, the same exposure
  pattern step-07's own notes already flagged for itself.
