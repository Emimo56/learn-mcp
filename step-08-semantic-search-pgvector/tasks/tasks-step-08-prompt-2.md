# Step 08 — Prompt 2: plan retrieval (no code yet)

## Prompt 2 — plan mode

Original prompt (step README, instruction 2):

> Read the book lessons 19.13 to 19.16 and field guide F4 linked in this step, and the Neon pgvector docs. Explain passages, embeddings, cosine distance, the threshold and abstaining in plain words. Then plan search by meaning for this server: the tables and migration, one passage per rule, the embeddings model (bge-m3 on Workers AI, 1,024 dimensions), how every search stays inside the signed-in company under row-level security (including the dedicated-tier company from step 7), the tools, and the question set. Don't write code yet.

This whole prompt is explanation and planning — no files change. Broken into small tasks so each concept lands before the next.

### Task 1 — Read the book lessons ✅ done

**Purpose:** build the mental model before touching pgvector, so the SQL and code make sense instead of being copied blind.

**What to do:** read, in order:
1. [19.13 How does a search find a rule by its meaning?](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/retrieval-from-zero/)
2. [19.14 Where does a search by meaning go wrong?](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/embeddings-and-pgvector-in-depth/)
3. [19.15 What if the policies do not answer the question?](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/answers-that-cite-or-abstain/)
4. [19.16 How do you know the search still works?](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/measuring-retrieval/)
5. [Field guide F4, Embeddings and vectors from zero](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/field-guide-business-data-and-retrieval/#f4-embeddings-and-vectors-from-zero)
6. [Neon: the pgvector extension](https://neon.com/docs/extensions/pgvector)

**Manual instructions for you:** open each link yourself and skim it — reading the source is what "Learn first" is for. Summaries below are from reading each page directly, not from memory.

**1. [19.13 How does a search find a rule by its meaning?](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/retrieval-from-zero/)**
- *Passages:* a document is split into short chunks — one passage per rule here — each stored with its document and line number, so an answer can cite exactly where it came from.
- *Embeddings:* a model turns text into a vector of numbers placed so similar meanings land near each other (the book's example: "PO" and "purchase order" end up close). Vector length = dimensions (1,024 here); the column type (`vector(1024)`) must match exactly.
- *Nearest-neighbor search:* cosine distance (`<=>`) measures direction, not length; convert to similarity with `1 - distance`. An HNSW index speeds this up but is approximate, and only kicks in with `ORDER BY <distance> LIMIT n`. At small scale (a dozen passages) the database just scans and sorts — no index needed.
- *Tenant scoping:* every query filters by `tenant_id`. The company column must live on the **same row** as the embedding — the book tested splitting them into separate tables and lost 2 of 5 expected passages purely from the join.

**2. [19.14 Where does a search by meaning go wrong?](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/embeddings-and-pgvector-in-depth/)**
- *Cosine distance in depth:* nearly-aligned ≈ 0.04, right angles = 1.00, opposite = 2.00 (the max).
- *What embeddings get wrong:* retrieval always returns *something* nearest — never "nothing" — which is why a threshold and abstain are required. Amounts aren't meaning ("$400" vs "$4,000" scored identically in the book's test). Exact codes (PO numbers) rank poorly. Edit a rule's text and its embedding goes stale until re-embedded.
- *Words vs. meaning:* meaning wins on differently-worded questions; word-search wins on exact terms. Hybrid search (merging both via reciprocal rank fusion) can also push up wrong matches on common words — the book's rule: **adopt it only if the question set shows it helps.**
- *Cost:* one embedding ≈ 4 KB — over 50× the size of its own text.

**3. [19.15 What if the policies do not answer the question?](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/answers-that-cite-or-abstain/)**
- *Citations:* every answer cites document + line — one passage, one rule, one citable fact.
- *Threshold:* the floor similarity the tool accepts; below it → abstain. Tuned later against the question set (19.16).
- *Abstaining:* a totally off-topic question scores near zero on everything → tool returns no passages, `abstained: true`, and a message telling the model to say plainly the policies don't cover it — never fill the gap from training knowledge. Document *selection* (what's even loaded) is a separate, earlier, admin decision.

**4. [19.16 How do you know the search still works?](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/measuring-retrieval/)**
- *The fixed question set:* 12 questions, 6 per company — 5 answerable + 1 off-topic each, written with a domain expert, not guessed.
- *How it measures:* found-in-top-3 (is the right passage in the top 3?) and correct abstention (did the off-topic question actually abstain?). The book's own example: one-passage-per-rule scores 10/10 + 2/2; whole-document passages drop one company to 7/10 — and that regression is exactly what should fail the build.
- *In CI:* runs on every build as an automatic gate.

**5. [Field guide F4 — Embeddings and vectors from zero](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/field-guide-business-data-and-retrieval/#f4-embeddings-and-vectors-from-zero)**
- Model: `bge-m3` (BAAI), 1,024 dimensions, up to 8,192 input tokens, via Cloudflare Workers AI as `@cf/baai/bge-m3`.
- Free allowance: 10,000 neurons/day; bge-m3 costs ~1,075 neurons per million input tokens (~9M tokens/day free).
- Test embedder: a non-model fixed word-list mapper, deterministic, no network — "checks wiring, not quality." Its own threshold is 0.3; bge-m3's starting threshold is 0.5, tuned from there.

**6. [Neon: the pgvector extension](https://neon.com/docs/extensions/pgvector)**
- Enable with `CREATE EXTENSION IF NOT EXISTS vector;` (per database, every Neon plan).
- Column type: `VECTOR(n)`, e.g. `embedding VECTOR(1024)`.
- Distance operators: `<->` (L2), `<#>` (inner product), **`<=>` (cosine — what this step uses)**, `<+>` (L1).
- The index only activates when a query has **both** `ORDER BY <distance>` and `LIMIT`.
- HNSW: `CREATE INDEX ON items USING hnsw (embedding vector_cosine_ops);` — operator class must match the query's distance operator. Build options `m` (default 16), `ef_construction` (default 64); query-time recall tuned with `SET hnsw.ef_search = 100;` (default 40).

### Task 2 — Explain the five concepts back, in plain words ✅ done (walked through PRIMM-style in chat)

**Purpose:** the practice-questions and the exam test whether you can explain these, not whether you can paste code.

**Concepts to be able to explain, in your own words, before moving on:**
- **Passage** — one short piece of a document (one rule), stored as one row with its document name and line number.
- **Embedding** — a list of numbers a model produces from text, where similar meaning → similar numbers.
- **Cosine distance** — how far apart two embeddings point (`<=>` in pgvector); smaller = closer in meaning.
- **Threshold** — the cut-off similarity below which the search refuses to answer.
- **Abstain** — returning "not found" instead of the closest-but-wrong passage.

**What to do:** I'll ask you to explain each one back to me in a sentence, PRIMM-style (predict what happens before I confirm), before we plan the schema.

### Task 3 — Plan the tables and migration (talk only, no SQL file yet) ✅ done

**Purpose:** decide the shape of `policy_documents` and `policy_passages` before writing the migration, so prompt 3 is just typing out an already-agreed plan.

**What to discuss:**
1. `policy_documents`: which company (`org_id`), which document, current version.
2. `policy_passages`: `org_id`, `document_id`, `line`, `content`, `embedding vector(1024)`.
3. Why the company id lives in both tables (so RLS can be forced on each one independently).
4. The new `description` and `description_embedding` columns on `products`.

### Task 4 — Plan the embeddings model ✅ done

**Purpose:** decide, before coding, why the question and every passage must share the same model and dimension count.

**What to discuss:**
1. `bge-m3` on Workers AI, 1,024-dimension vectors.
2. Why a 768-dimension column would reject every insert from a 1,024-dimension model.
3. Why a *different* model for passages vs. questions makes cosine distance meaningless (same idea as practice question 1).

### Task 5 — Plan tenant-scoped search ✅ done

**Purpose:** decide how step 7's row-level security extends to the new tables before writing any `search_sales_policy` code.

**What to discuss:**
1. Every search runs inside a `forTenant()` transaction (same helper as step 6/7), never a raw query.
2. This must also work for a dedicated-tier company (its own Neon database) from step 7 — the search tool shouldn't care which tier it's talking to.
3. No tool ever takes a company id as an argument — it always comes from the resolved tenant context.

### Task 6 — Plan the tools and the question set ✅ done

**Purpose:** decide the tool surface and how you'll measure it before building either.

**What to discuss:**
1. `search_sales_policy` (read-only): top 3 passages, cite document + line + similarity, or `abstained: true`.
2. `find_products` (read-only): product search by meaning.
3. `add_policy_document` (admin-only): replace a document's passages.
4. `evals/retrieval.json`: twelve questions, six per company, each with an expected document/line or `abstain`.

## Status: all 6 tasks done — walked through in chat, PRIMM-style. No files changed except this log (prompt 2 is plan-only by design). Ready for prompt 3 (the pgvector migration).
