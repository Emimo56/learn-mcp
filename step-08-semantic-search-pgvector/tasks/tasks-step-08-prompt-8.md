# Step 08 — Prompt 8: indexes, cost, deploy, test

## Prompt 8 — EXPLAIN, HNSW, cost, deploy

Original prompt (step README, instruction 8):

> Show me with EXPLAIN whether a search uses a vector index at this size, add an HNSW index and explain when it starts to matter, and estimate the storage and Workers AI cost per thousand passages. Then deploy and give me prompts to try in Claude and ChatGPT as users of two companies: a policy question in the user's own words, a question the policies don't answer (it must abstain), a product search by meaning, and the same question asked by each company getting each company's own rule.

### Task 1 — Run `EXPLAIN` before any index

**Purpose:** see what the planner actually does today, before adding an index "just in case" (practice question 9 — at a small table size, a sequential scan is fast and exact).

**What to do:** run `EXPLAIN ANALYZE SELECT ... ORDER BY embedding <=> $1 LIMIT 3;` against the real passages table and show the plan.

**PRIMM — Predict:** with only a few dozen passages, guess whether the plan shows a sequential scan or an index scan, before running it.

### Task 2 — Add the HNSW index

**Purpose:** at scale, an exact scan gets slow; HNSW trades exactness for speed.

**What to do:**
```sql
CREATE INDEX ON policy_passages USING hnsw (embedding vector_cosine_ops);
```
Re-run `EXPLAIN ANALYZE` and compare the plan and timing.

**Explain:** when this index starts to matter — not at dozens of rows, but once a table grows into the thousands, where a sequential scan would re-read every row for every search.

### Task 3 — Estimate cost per 1,000 passages

**Purpose:** a client will ask "what does this cost us" — this is a concrete number to answer with.

**What to do:**
1. Storage: `vector(1024)` is roughly 4 bytes × 1024 = ~4 KB per embedding, plus the `content`/row overhead — estimate per 1,000 passages.
2. Workers AI: check the current bge-m3 pricing and the daily free allowance (linked in the step's Official docs) and estimate the cost to embed 1,000 passages once.

### Task 4 — Deploy

**Purpose:** step 8 only deploys when you ask for it (AGENTS.md: "only deploy when asked... a deploy publishes a public URL").

**What to do:** run `cf deploy` once you explicitly tell me to.

**Manual instructions for you:** confirm you want this deployed now — it publishes a public URL under your own Cloudflare account.

### Task 5 — Cross-client, cross-company test prompts

**Purpose:** the submission checklist needs evidence in both claude.ai/Claude Desktop and ChatGPT, across both companies, for both tools.

**What to do:** I'll give you four prompts to paste as a signed-in user of each company:
1. A policy question phrased in your own words (not the document's wording).
2. A question the policies don't answer — must abstain, and the model should say so plainly.
3. A product search by meaning (not by exact name).
4. The same policy question asked as company A and as company B — each should get *that company's own* rule (this is the discount-limit difference from prompt 4, task 4, showing up end-to-end).

**Manual instructions for you:** run these yourself in Claude and ChatGPT, take the `claude.png`/`chatgpt.png` screenshots the checklist requires (one cited answer, one abstention), and record both in the step folder.

## Status: not started
