# Step 08 — Prompt 4: embedding

## Prompt 4 — embed the documents

Original prompt (step README, instruction 4):

> Add the AI binding to cloudflare.config.ts and an embed() helper that calls @cf/baai/bge-m3 and fails loudly unless every vector has 1,024 numbers. Add a deterministic test embedder selected by an environment variable, and turn remote bindings off in the test config (remoteBindings: false), so unit tests and CI need no network and no Cloudflare login. Write short sales policies for two companies (discounts, returns, credit terms, as numbered rules, with a lower discount limit for one company), and an npm run embed script that splits them into one passage per rule, embeds them and loads them for each company. The embed script runs on my machine and calls Workers AI with an API token: keep the token in a git-ignored file and name it something cf doesn't read, such as WORKERS_AI_API_TOKEN, because cf uses a CLOUDFLARE_API_TOKEN it finds (in the environment or a .env file) for deploys too. Explain why the question and the passages must use the same model.

### Task 1 — Add the `AI` binding ✅ done — user added `AI: bindings.ai({ dev: { remote: true } })` to cloudflare.config.ts. `dev.remote: true` needed because Workers AI has no local simulation (unlike Hyperdrive, which simulates via .env.local). Typecheck clean.

**Purpose:** gives the Worker access to Workers AI models (bge-m3) without a separate API key at request time.

**What to do:** in `cloudflare.config.ts`, add the binding (follow the typed-config pattern the other bindings already use):
```ts
bindings.ai()
```
or whatever the Cloudflare CLI's typed helper is named for this release — I'll check the current `cf` config API and show you the exact line before writing it.

**Manual instructions for you:** none — this binding needs no secret.

### Task 2 — Write `embed()` ✅ done — user created src/embeddings.ts with the dimension guard and the "data" in result type-narrowing check (bge-m3's output type is a union). Typecheck clean.

**Purpose:** one function every caller (the embed script, `search_sales_policy`, `find_products`, `add_policy_document`) goes through, so the "fail loudly on wrong dimensions" check lives in one place.

**What to do:**
```ts
export async function embed(ai: Ai, text: string): Promise<number[]> {
  const result = await ai.run("@cf/baai/bge-m3", { text: [text] });
  const vector = result.data[0];
  if (vector.length !== 1024) {
    throw new Error(`Expected 1024 dimensions, got ${vector.length}`);
  }
  return vector;
}
```
**PRIMM — Predict:** what happens if Workers AI changes bge-m3's output size in a future update? (Answer: every call throws immediately instead of silently storing a mismatched vector that later fails at the database layer with a confusing error.)

### Task 3 — Add a deterministic test embedder ✅ done — user added `testEmbed()` to src/embeddings.ts, changed `embed()`'s signature to take `env: { AI: Ai; EMBEDDER?: string }` and short-circuit to `testEmbed()` when `EMBEDDER === "test"`, switched cloudflare.config.ts to the function form (`defineConfig(({ mode }) => {...})`) with `EMBEDDER: bindings.text(isTest ? "test" : "live")`, and added `remoteBindings: false` to vitest.config.ts. Typecheck clean; `npm test` 41/41 passing (the deterministic embedder never calls the real AI binding, so Vitest's `remoteBindings: false` never needs to open a remote session for it).

**Purpose:** tests and CI must not depend on a network call or a Cloudflare login.

**What to do:**
1. Write a pure-function test embedder — e.g. a hash of the input text turned into a fixed-length 1024-number array — so the same text always produces the same vector, with no network call.
2. Select it by an environment variable (e.g. `EMBEDDER=test`), checked once at the module boundary, so the rest of the code just calls `embed()` without knowing which implementation is active.
3. In the Vitest/Cloudflare test config, set `remoteBindings: false` so `AI` isn't reached at all during `npm test`.

**Explain:** this mirrors the same "swap the real thing for a deterministic fake under test" idea you've already used for other bindings — the goal is a test suite that is fast and doesn't need credentials, not a test of Workers AI itself.

### Task 4 — Write the two companies' sales policies ✅ done — user created policies/acme.md (10% discount cap) and policies/beta.md (20% discount cap), each 7 numbered rules (discounts, returns, credit terms), one rule per line, matching the drafted wording exactly. Verified by reading both files back.

**Purpose:** real content to search, with a *deliberate* difference between companies so cross-tenant tests (prompt 5/task 6) have something to catch.

**What to do:** write discounts, returns and credit-terms rules as short numbered lists for two companies (reuse step 7's Acme/Beta or similar), with **one company's maximum discount lower than the other's** — that intentional difference is what a leaked-passage bug would expose.

**Manual instructions for you:** read both policy documents once I draft them and confirm the numbers/wording make sense as "company policy" before they're embedded (a typo here becomes a wrong search result later, not a bug in the code).

### Task 5 — Write `npm run embed` ✅ done — user created scripts/embed-policies.ts (parses policies/*.md into one passage per numbered rule, calls Workers AI's REST endpoint directly since this runs outside the Worker, upserts policy_documents and replaces policy_passages per org_id) and added the `"embed"` script to package.json. Typecheck clean. CLOUDFLARE_ACCOUNT_ID and WORKERS_AI_API_TOKEN added to .dev.vars (names verified present, values never read into chat).

**Purpose:** a script that splits each policy document into one passage per rule, embeds each one, and loads it per company — this is what actually populates `policy_passages`.

**What to do:**
1. Parse each policy document into passages (one numbered rule → one passage, with its line number).
2. Call `embed()` for each passage.
3. Insert (or upsert, replacing the previous version) into `policy_documents`/`policy_passages` for the right `org_id`.
4. Add the script to `package.json`: `"embed": "..."`.

### Task 6 — The `WORKERS_AI_API_TOKEN` secret ✅ done — token created in the Cloudflare dashboard (`learn-mcp-step-08-workers-ai`), stored in .dev.vars (git-ignored, never pasted in chat), named to avoid colliding with cf's own CLOUDFLARE_API_TOKEN. Scope confirmed by the user: Workers AI Edit/Read only, on the one account, no other service or zone permission — narrow as intended. npm run embed already ran successfully against the real database (Task 5) using this token.

**Purpose:** the embed script runs on *your* machine (not inside the deployed Worker), so it needs its own API token — and it must not collide with `cf`'s own `CLOUDFLARE_API_TOKEN`, which `cf` picks up automatically for deploys.

**What to do:** I'll show you where to add a git-ignored file (e.g. `.env.local`, already in `.gitignore`) holding `WORKERS_AI_API_TOKEN=...`, and the script reads that variable name specifically — never `CLOUDFLARE_API_TOKEN`.

**Manual instructions for you:** create the token in the Cloudflare dashboard yourself and paste it into that git-ignored file yourself — it never goes in chat.

### Task 7 — Explain: why must the question and passages share a model ✅ done — explained that an embedding model builds its own internal geometry (a "map"), so cosine similarity only means anything when both vectors were placed on the same map; a dimension match between two different models doesn't fix this, since they still have unrelated coordinate systems. Walked through a concrete failure scenario (upgrading the embed script's model without updating the search tool's question-embedding call) and noted this kind of mismatch throws no error — only a retrieval eval (Prompt 6) would catch it.

**Purpose:** this is practice question 1 — a common real mistake.

**Explanation to confirm you can repeat back:** cosine distance only means something when both vectors were produced the *same way*. Two different models (even with the same output length) place "similar meaning" in different, unrelated directions in their own vector spaces — comparing across them is like comparing a mile-marker on two different roads. The fix is always: one model, used for every embedding on both sides of the comparison.

## Status: done — all 7 tasks complete

Summary of what Prompt 4 built:
- `cloudflare.config.ts`: `AI` binding (`dev.remote: true`) and an `EMBEDDER` binding switched by Vitest's `mode` (function-form config).
- `src/embeddings.ts`: `embed()` (real bge-m3 call with dimension guard and union-type narrowing) and `testEmbed()` (deterministic, no-network fake used when `EMBEDDER === "test"`).
- `vitest.config.ts`: `remoteBindings: false`, so `npm test` never opens a remote session for `AI`.
- `policies/acme.md` (10% discount cap) and `policies/beta.md` (20% discount cap) — 7 numbered rules each, the deliberate difference prompt 5/6's cross-tenant tests will check against.
- `scripts/embed-policies.ts` + `npm run embed` — parses both policy files, calls Workers AI's REST endpoint directly (outside the Worker), and loads `policy_documents`/`policy_passages` for `org-acme-matrix` and `org-beta-matrix`. Already run successfully against the real Neon database: 7 passages per company, every embedding confirmed at 1,024 dimensions.
- `WORKERS_AI_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` in `.dev.vars` (git-ignored, never pasted in chat); token scope confirmed narrow (Workers AI Edit/Read, one account only).
- Explained why the question and passages must share one embedding model.

Typecheck: clean. Tests: 41/41 passing. Outstanding housekeeping item (unrelated to Prompt 4, already logged in NOTES.md): rotate the `step06_connector` Neon password once step 8 wraps up, since it appeared in a test's noisy error output.

Next: Prompt 5 (search tools: `search_sales_policy`, `find_products`, cross-tenant test).
