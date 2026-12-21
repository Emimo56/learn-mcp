# Step 5 prompt 2 — plan Neon integration

Planning notes from prompt 2 of step 5's "Build it with Claude Code" section.
No code was written for this prompt — it only designs how prompt 3's code will
connect the Worker to Neon. Kept here (not in `NOTES.md`) because it's a design
record, not the submission write-up.

## Context

Step 5 replaces the KV notes example with a real Neon Postgres business database.
`step-05-relational-databases/` was copied from step 4 (commit `69b08d8`). Three
Neon branches exist for this step: `step-05` (permanent), `step-05-dev` (scratch),
and `step-05-test` (dedicated to test runs). This plan designs *how* the Worker
will connect to Neon, how migrations will be tracked, and how tests will run
against a real database. Prompt 3 is where the code gets written, one small
chunk at a time (PRIMM).

**Observation, already resolved — no action needed:** the step-04→step-05 copy
already dropped the KV notes tools, resources and prompt, and the `NOTES` KV
binding (compare `step-04-auth/src/index.ts`, which still has `list_notes`,
`get_note`, `create_note`, `delete_note`, the `note://` resource and
`summarize_notes`, against `step-05-relational-databases/src/index.ts`, which only
has `list_company_members`). The step 5 README's prompt 3 asks for that removal
explicitly, so nothing is broken — it just happened a prompt early. Confirmed
`test/index.test.ts` was cleaned the same way (only tests `list_company_members`).

## Design decisions

- **Driver:** `pg` (node-postgres), as the prompt specifies and as Neon recommends
  for Hyperdrive compatibility in step 6.
- **Connection module:** new `src/db.ts`, exporting a `getPool(env)` (or similar)
  that lazily creates one `pg.Pool` per Worker isolate from `env.DATABASE_URL`,
  with an `on("error", ...)` listener attached to the pool/every client so a
  dropped idle connection is logged, not thrown as an unhandled rejection that
  would crash an unrelated request.
- **Migrations:** a new `db/migrations/` folder (separate from the existing
  `migrations/` folder, which holds the D1/Better Auth schema — different
  database, kept apart deliberately) holding numbered `NNNN_description.sql`
  files. A small runner script (e.g. `scripts/migrate.ts`, run via
  `npm run db:migrate`) applies any file not yet recorded in a
  `schema_migrations(filename text primary key, applied_at timestamptz)` table it
  creates on first run, in filename order, each in its own transaction.
- **Secrets:** `DATABASE_URL` added to `.dev.vars.example` (placeholder) and set
  for real via `cf workers secrets update DATABASE_URL` (the user runs this
  command themselves in their own terminal) for the deployed Worker, and in the
  user's own `.dev.vars` (gitignored) for local `cf dev` runs, pointed at
  `step-05-dev` locally and `step-05` when deployed.
- **Tests:** the `step-05-test` Neon branch. `vitest.config.ts` reads a
  `DATABASE_URL_TEST` env var; a `beforeAll` in the test setup runs the same
  migration runner against it before the suite, so tests always start from a
  known, migrated schema — real SQL, never a mock, so a wrong JOIN or constraint
  actually fails a test.
- **What prompt 2 did NOT do:** no `pg` install, no `src/db.ts`, no
  `db/migrations/` folder, no removal of anything — planning only.

## Files prompt 3 will touch

- `step-05-relational-databases/package.json` — add `pg`, `@types/pg`.
- `step-05-relational-databases/src/db.ts` — new, the pool + error listener.
- `step-05-relational-databases/db/migrations/` — new folder, first migration.
- `step-05-relational-databases/scripts/migrate.ts` — new, the runner.
- `step-05-relational-databases/.dev.vars.example` — add `DATABASE_URL`.
- `step-05-relational-databases/vitest.config.ts` / test setup — point tests at
  `step-05-test` via `DATABASE_URL_TEST`.

## Verification (once prompt 3 lands code)

- `npm run typecheck` and `npm test` from inside `step-05-relational-databases/`.
- `npm run db:migrate` against `step-05-dev`, confirm `schema_migrations` row
  appears and re-running is a no-op.
- `npm run dev`, confirm the Worker still boots and `list_company_members` still
  works (nothing Neon-related breaks auth).
