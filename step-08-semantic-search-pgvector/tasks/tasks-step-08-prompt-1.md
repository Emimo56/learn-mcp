# Step 08 — Prompt 1: copy step 07 into step 08

## Prompt 1 — copy the step

Original prompt (step README, instruction 1):

> Copy my step-07 code into step-08-semantic-search-pgvector/ and set it up as a new step by following "Copying a step" in AGENTS.md, so it deploys as learn-mcp-step-08 with its own resources and my earlier steps keep working while they are graded. Before you create anything, list what you will copy, rename and create, and tell me anything I have to do by hand.

Broken into small tasks, done one at a time. Nothing is done yet.

### Task 1 — List the plan (no files touched)

**Purpose:** AGENTS.md's "Copying a step" rule says to list what will be copied, renamed and created *before* creating anything, so you can catch a mistake before it costs an undo.

**What to do:**
1. I list every source/config file to copy from `step-07-multi-tenancy/`.
2. I list every file to skip (`README.md`, `NOTES.md`, `node_modules/`, `.cloudflare/`, `.wrangler/`, `dist/`, `.dev.vars`).
3. I list every place the step number changes (`07` → `08`): Worker name, `cloudflare.config.ts`, `package.json`, server name in code, `BETTER_AUTH_URL`, queue/Workflow names if any.
4. I list every **new** resource step 8 needs of its own: a new D1 auth database (`learn-mcp-step-08-auth`), a fresh `.dev.vars` with a new `BETTER_AUTH_SECRET`, and a new Neon branch `step-08` created from step 7's branch (with its own Hyperdrive config).
5. I tell you which of those need you to act by hand (Neon branch creation, Hyperdrive config, any Cloudflare dashboard step, pasting a secret value) — per AGENTS.md, Claude writes the `cf` command, you run anything that touches a secret value in your own terminal.

**Manual instructions for you:** nothing yet — this task is just me listing the plan. Read it and tell me to go ahead, or correct anything before I touch a file.

### Task 2 — Copy source and config files

**Purpose:** get step 8 building from a known-good starting point (step 7, fully tenant-aware) rather than from scratch.

**What to do:**
1. Copy `src/`, `migrations/`, `test/`, `scripts/`, `db/`, `cloudflare.config.ts`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `package.json`, `package-lock.json`, `.dev.vars.example`, `diagrams/`, `TENANCY.md` from `step-07-multi-tenancy/` into `step-08-semantic-search-pgvector/`.
2. Skip `README.md` (bootcamp-owned, must not change), `NOTES.md` (yours, step-08 gets its own), `node_modules/`, `.cloudflare/`, `.wrangler/`, `dist/`, `.dev.vars`, `screenshots/`, `claude.png`, `chatgpt.png`.

**Manual instructions for you:** none — this is a plain file copy, reversible (nothing in step-07 is touched or deleted).

### Task 3 — Rename every step-07 reference to step-08

**Purpose:** step 8 must deploy as its own Worker (`learn-mcp-step-08`), not collide with or overwrite step 7, which is still live and may still be graded.

**What to do:**
1. In `cloudflare.config.ts`: change the Worker `name` to `learn-mcp-step-08`.
2. In `package.json`: update the `name` field and any script referencing `step-07`.
3. In the server code (`src/index.ts` or wherever `createMcpHandler`/server name is set): update the MCP server's own `name`.
4. Update `BETTER_AUTH_URL` (and any other URL containing `step-07`) to `step-08`.
5. Search the whole copied tree for the literal string `step-07` or `step07` and confirm every remaining occurrence is deliberate (e.g. a comment referencing where the code came from is fine; a live config value is not).

**Manual instructions for you:** none yet.

### Task 4 — New dedicated resources for step 8

**Purpose:** AGENTS.md: "Give the step its own resources, never the previous step's" — sharing a D1 database, KV namespace or Neon branch with step 7 means a step-8 migration could corrupt step-7's data while it's still being graded.

**What to do:**
1. I write the `cf d1 create learn-mcp-step-08-auth` command (and the matching `d1_databases` binding in `cloudflare.config.ts`) for you to review before running.
2. I write the migration-apply command for the new D1 database.
3. I generate a fresh `.dev.vars` from `.dev.vars.example`.

**Manual instructions for you:**
- Run `cf workers secrets update BETTER_AUTH_SECRET` yourself in your own terminal and paste a newly generated secret value at its prompt — I'll give you the exact command, but never the secret itself in chat.
- Create the Neon branch `step-08` from step 7's branch in the Neon console (or tell me to give you the `cf`/Neon CLI command to run yourself) — this is a new resource.
- Create the matching Hyperdrive config once the branch exists (I'll give you the `npx cf hyperdrive create` command; you run it since it returns a database password).

### Task 5 — Compatibility date and install

**Purpose:** every step pins `compatibilityDate` to the day it's created, in UTC, per the tech-stack table in AGENTS.md.

**What to do:**
1. Set `compatibilityDate` in `cloudflare.config.ts` to today's date (UTC).
2. Run `npm install` inside `step-08-semantic-search-pgvector/`.

**Manual instructions for you:** none — this runs in your terminal via me, nothing destructive.

### Task 6 — Confirm it builds

**Purpose:** step 8 must be able to `cd` into on its own and run, before any new pgvector code is added.

**What to do:**
1. Run `npm run typecheck`.
2. Run `npm test`.
3. Fix anything that fails only because of the rename (it should otherwise behave exactly like step 7).

**Manual instructions for you:** none.

## Status: not started
