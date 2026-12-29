# Step 08 — Prompt 8: indexes, cost, deploy, test

## Prompt 8 — EXPLAIN, HNSW, cost, deploy

Original prompt (step README, instruction 8):

> Show me with EXPLAIN whether a search uses a vector index at this size, add an HNSW index and explain when it starts to matter, and estimate the storage and Workers AI cost per thousand passages. Then deploy and give me prompts to try in Claude and ChatGPT as users of two companies: a policy question in the user's own words, a question the policies don't answer (it must abstain), a product search by meaning, and the same question asked by each company getting each company's own rule.

### Task 1 — Run `EXPLAIN` before any index ✅ done — at 14 real passages, `EXPLAIN ANALYZE` showed two `Seq Scan` nodes, no index used — matches the learner's own prediction. Execution time 8.35ms.

**Purpose:** see what the planner actually does today, before adding an index "just in case" (practice question 9 — at a small table size, a sequential scan is fast and exact).

**What to do:** run `EXPLAIN ANALYZE SELECT ... ORDER BY embedding <=> $1 LIMIT 3;` against the real passages table and show the plan.

**PRIMM — Predict:** with only a few dozen passages, guess whether the plan shows a sequential scan or an index scan, before running it.

### Task 2 — Add the HNSW index ✅ done — added via `db/migrations/0013_add_hnsw_index.sql`. Re-ran `EXPLAIN ANALYZE` after creating it: Postgres still chose `Seq Scan`, not the new index — confirms the index exists but isn't worth using yet at 14 rows (matches practice question 9: it starts mattering at thousands of rows, not dozens). Execution time appeared to drop, but that was caching/fresh statistics, not the index (never used in the plan) — flagged explicitly so this isn't miscredited.

**Purpose:** at scale, an exact scan gets slow; HNSW trades exactness for speed.

**What to do:**
```sql
CREATE INDEX ON policy_passages USING hnsw (embedding vector_cosine_ops);
```
Re-run `EXPLAIN ANALYZE` and compare the plan and timing.

**Explain:** when this index starts to matter — not at dozens of rows, but once a table grows into the thousands, where a sequential scan would re-read every row for every search.

### Task 3 — Estimate cost per 1,000 passages ✅ done — storage: ~4 MB for 1,000 passages (confirmed against pgvector's own documented formula, `4 × dimensions + 8 bytes`, which matched measured per-row byte sizes almost exactly). Noted honestly that pgvector's docs give no formula for HNSW index size relative to raw data — didn't invent a multiplier. Workers AI: ~$0.00025 to embed 1,000 passages once (well under the daily free allowance), confirmed against Cloudflare's current pricing page.

**Purpose:** a client will ask "what does this cost us" — this is a concrete number to answer with.

**What to do:**
1. Storage: `vector(1024)` is roughly 4 bytes × 1024 = ~4 KB per embedding, plus the `content`/row overhead — estimate per 1,000 passages.
2. Workers AI: check the current bge-m3 pricing and the daily free allowance (linked in the step's Official docs) and estimate the cost to embed 1,000 passages once.

### Task 4 — Deploy ✅ done — deployed with `cf deploy --secrets-file` (a temporary file holding only `BETTER_AUTH_SECRET` and `CONNECTOR_DATABASE_URL`, built from the existing `.dev.vars` and deleted right after — the Worker didn't exist yet, so these couldn't be set in advance). Live at `https://learn-mcp-step-08.emimo56.workers.dev/mcp`, confirmed with a `401 Unauthorized` response (correct — it means auth is enforced, not that something's broken). Recorded the URL in `NOTES.md`.

**Purpose:** step 8 only deploys when you ask for it (AGENTS.md: "only deploy when asked... a deploy publishes a public URL").

**What to do:** run `cf deploy` once you explicitly tell me to.

**Manual instructions for you:** confirm you want this deployed now — it publishes a public URL under your own Cloudflare account.

### Task 5 — Cross-client, cross-company test prompts ✅ done. Found and fixed a real gap along the way: a brand-new signed-up company has no `tenants` row at all, so no tool could route it — fixed by having `scripts/seed-test-company.ts` insert one, plus copy the source company's categories/products/policies (reusing existing embeddings, no re-embedding). Results:
  - **Claude Desktop, as Acme:** policy question → correctly cited the 14-day/store-credit rule; off-topic question → correctly abstained (one transient server error self-recovered on retry); laptop question → correctly found "Backpack" by meaning.
  - **ChatGPT, same company — two real client differences found:** Claude Desktop calls tools on its own judgment; ChatGPT needed the tool named explicitly, and even "product search tool" was ambiguous with ChatGPT's own built-in shopping search (it used that instead, the first time) — had to say "the find_products tool from my company's MCP connector (not a web search)" to get the right one called. Once named precisely, all three tests passed.
  - **Second company (Beta), same question as Acme:** Acme says no (14-day, store credit only); Beta says yes (21-day, refund allowed) — same question, same tool, genuinely different correct answers. Confirms multi-tenancy end-to-end through a real client.
  - **Screenshots:** `claude.png`/`chatgpt.png` (cited answers) and `claude-abstain.png`/`chatgpt-abstain.png` (abstentions) — all 4 confirmed saved and visually checked.

**Purpose:** the submission checklist needs evidence in both claude.ai/Claude Desktop and ChatGPT, across both companies, for both tools.

**What to do:** I'll give you four prompts to paste as a signed-in user of each company:
1. A policy question phrased in your own words (not the document's wording).
2. A question the policies don't answer — must abstain, and the model should say so plainly.
3. A product search by meaning (not by exact name).
4. The same policy question asked as company A and as company B — each should get *that company's own* rule (this is the discount-limit difference from prompt 4, task 4, showing up end-to-end).

**Manual instructions for you:** run these yourself in Claude and ChatGPT, take the `claude.png`/`chatgpt.png` screenshots the checklist requires (one cited answer, one abstention), and record both in the step folder.

## Status: done — all 5 tasks complete, including all 4 screenshots

Summary: `EXPLAIN` showed a sequential scan both before and after adding an HNSW index (correct at 14 rows — the planner doesn't use an index it's decided isn't worth it yet); storage/Workers AI cost estimated against each tool's own documented formula/pricing, with an honest gap flagged where pgvector's docs don't give one (HNSW index size); deployed to `https://learn-mcp-step-08.emimo56.workers.dev/mcp`; live-tested across both clients and two companies, finding and fixing a real gap (brand-new signed-up companies had no `tenants` row, so nothing could route them) along the way.

Typecheck and tests clean throughout (42/42). This is the last prompt of step 8 — once the screenshots are saved, the step itself should be ready for its submission checklist.
