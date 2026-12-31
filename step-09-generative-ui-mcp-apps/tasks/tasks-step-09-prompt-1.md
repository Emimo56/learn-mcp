# Prompt 1 — Copy step-08 into step-09

Source prompt (from the step 9 README):

> Copy my step-08 code into step-09-generative-ui-mcp-apps/ and set it up as a new step by following "Copying a step" in AGENTS.md, so it deploys as learn-mcp-step-09 with its own resources and my earlier steps keep working while they are graded. Before you create anything, list what you will copy, rename and create, and tell me anything I have to do by hand.

## Task 1 — Plan: what gets copied, renamed, and created

**Purpose:** AGENTS.md's "Copying a step" rule says to list the plan *before* creating anything, so nothing surprising happens and the learner knows up front what needs doing by hand (passwords/secrets never go through chat).

**What to do:** no code yet — just review and approve this plan:

- **Copy** (source/config only): `src/`, `scripts/`, `db/` (migrations), `evals/`, `test/`, `cloudflare.config.ts`, `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `.dev.vars.example`, `.gitignore`, `.github/workflows/step-08-ci.yml` → renamed to `step-09-ci.yml`.
- **Skip** (never copied): `README.md` (bootcamp-owned), `NOTES.md`, `node_modules/`, `.cloudflare/`, `.wrangler/`, `dist/`, `.dev.vars`, `.env.local`.
- **Rename everywhere:** `learn-mcp-step-08` → `learn-mcp-step-09` (Worker name in `cloudflare.config.ts` and `package.json`, server name in code), `step-08` → `step-09` in any BETTER_AUTH_URL / comments, queue/workflow names (none yet in this step).
- **New resources this step needs, never reused from step-08:**
  1. A new D1 database `learn-mcp-step-09-auth`, with auth migrations applied.
  2. A new KV namespace `learn-mcp-step-09-settings`.
  3. A new Neon branch `step-09`, created from the `step-08` branch (shared tier), plus `step-09-enterprise-acme`, created from `step-08-enterprise-acme` (dedicated tier) — mirroring step-08's two-branch setup.
  4. Two new Hyperdrive configs (query caching off) pointing at those two new branches.
- **Compatibility date:** set to today (UTC) in the new `cloudflare.config.ts`.
- **By hand (the learner does this, never pasted into chat):**
  - Generate/confirm a fresh `BETTER_AUTH_SECRET` for the new `.dev.vars` (Claude can generate the value, but the learner reviews `.dev.vars` locally — it's gitignored).
  - Any Hyperdrive `create` command needs the Neon database password — Claude writes the exact `npx cf hyperdrive create ...` command, but the learner runs it themselves in their own terminal so the password never enters the chat.
  - `cf workers secrets update BETTER_AUTH_SECRET` / `CONNECTOR_DATABASE_URL` for the deployed Worker — same reason, run by the learner in their own terminal.

**Manual instructions:** none yet for this task — just confirm this plan before Claude copies anything.

## Task 2 — Copy the files

**Purpose:** get a working, byte-identical starting point before changing anything, so any bug introduced later is easy to isolate (it wasn't in the copy step).

**What happens:** Claude copies the files listed above from `step-08-semantic-search-pgvector/` into `step-09-generative-ui-mcp-apps/`, skipping the excluded ones.

**Manual instructions:** none — this is a plain file copy, nothing destructive, nothing to approve by hand.

## Task 3 — Rename references to step-09

**Purpose:** so step 9 deploys as its own Worker (`learn-mcp-step-09`) instead of silently overwriting step 8's deployment when `cf deploy` runs.

**What happens:** Claude edits `cloudflare.config.ts`, `package.json`, and any in-code server name/comment that says "step-08" or "learn-mcp-step-08", updating them to step-09. Sets `compatibilityDate` to today.

**Manual instructions:** none — text edits only, you review the diff.

## Task 4 — Create step-09's own resources

**Purpose:** AGENTS.md's multi-tenancy/resource rule: every step gets its *own* D1 database, KV namespace, Neon branch(es) and Hyperdrive config(s), never the previous step's — otherwise two deployed Workers fight over the same database/queue.

**What happens (Claude runs these, you approve each):**
- `cf d1 create --name learn-mcp-step-09-auth`, then `cf d1 migrations apply <new-id>` (local, then remote) to set up auth tables.
- `cf kv namespaces create --title learn-mcp-step-09-settings`.
- Point the config at the new D1/KV IDs.

**Manual instructions:**
- Creating the two Neon branches (`step-09` from `step-08`, `step-09-enterprise-acme` from `step-08-enterprise-acme`) happens in the Neon console or via a command the learner runs — Claude will give exact steps when we get here.
- Creating the two Hyperdrive configs needs the Neon branch's connection password — Claude writes the `npx cf hyperdrive create ...` command, you run it in your own terminal.

## Task 5 — Local secrets and install

**Purpose:** get a local `.dev.vars` so `cf dev` and tests can run, without ever putting a real secret in the chat.

**What happens:** Claude copies `.dev.vars.example` → `.dev.vars` and fills in placeholder values; you fill in or confirm the real `BETTER_AUTH_SECRET` and `CONNECTOR_DATABASE_URL` locally (gitignored, never committed, never pasted here).

**Manual instructions:** open `step-09-generative-ui-mcp-apps/.dev.vars` yourself afterward and check the values look right before running anything.

## Task 6 — Install, typecheck, test

**Purpose:** confirm the copy actually works before building anything new on top of it.

**What happens:** `npm install`, then `npm run typecheck` and `npm test` inside `step-09-generative-ui-mcp-apps/`. Both should pass the same way they did in step 8 (same code, just renamed).

**Manual instructions:** none — just watch the output with Claude and confirm it's green.
