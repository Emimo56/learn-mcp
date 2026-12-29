# Prompt 2 — planning search by meaning: concepts and decisions

Prompt 2 was plan-only: no code or config files changed. It covered the six
"Learn first" links for this step and worked through the core concepts behind
pgvector search before any schema or code was written (that came in Prompts 3
and 4).

---

## Core concepts worked through (PRIMM-style: predict, then confirm)

**Passage:** one row per *rule*, not a fixed-size chunk of text. Chosen so a
citation can point to an exact rule ("discount rules, item 2") instead of an
arbitrary slice of a document that might cut a sentence in half.

**Embedding:** a fixed-length list of numbers (1,024 of them, for bge-m3) that
represents the *meaning* of a piece of text, not its exact words. Two pieces
of text with similar meaning get embeddings that are numerically close to
each other, even if they share few or no words in common.

**Cosine distance:** the specific way "numerically close" is measured for
these vectors — pgvector's `<=>` operator. Smaller distance means more
similar meaning; `1 - distance` gives a similarity score in a more intuitive
0–1 range.

**Threshold + abstain:** rather than always returning the closest match, a
search tool compares the best match's similarity against a fixed threshold.
Below it, the tool says "I don't know" (`abstained: true` + a message)
instead of returning the *closest wrong answer* — better to admit uncertainty
than confidently cite the wrong policy.

**Embedding-model consistency:** the same model (bge-m3) must embed both the
stored passages *and* the incoming search query. Two different embedding
models produce vectors that aren't comparable at all, even if both happen to
be 1,024 numbers long — cosine distance between them would be meaningless,
not just slightly off. This is why `embed()` (Prompt 4) is the single function
every caller goes through: one model, enforced in one place.

---

## Schema and architecture decisions made here (built in Prompt 3/4)

- **`policy_documents` / `policy_passages`** — two tables: one row per
  document version, one row per rule/passage within it. `org_id` is part of
  the primary key on both, not just a column, so two companies can each have
  their own "returns policy" document without colliding.
- **Tenant-scoped search, no exceptions:** search tools never take a company
  ID as an argument — the company always comes from the already-resolved,
  server-side tenant context (same rule as every other tool in this server
  since step 7). This is what stops a caller from spoofing which company's
  policies they search.
- **Still read-only:** `search_sales_policy` and `find_products` call Workers
  AI (to embed the query) but are still read-only tools — calling an AI model
  to interpret a request isn't a "write," so their `readOnlyHint` annotation
  stays `true`.
- **Per-company isolation, not just per-row:** a question about one company's
  policy should never accidentally retrieve another company's passage, even
  an off-topic one — same row-level-security boundary as every other table in
  this server, applied here via forced RLS (see `rls-notes.md` and
  `notes-prompt-3.md`).
- **Eval plan:** a fixed set of test questions with known expected answers,
  measuring found-in-top-3 and correct-abstention rates, to be run in CI
  (Prompt 7) so a later change can't silently make retrieval worse without
  anyone noticing.

---

## Why this prompt mattered

Everything built in Prompt 3 (the `policy_documents`/`policy_passages`
tables and their RLS policies) and Prompt 4 (`embed()`, the test embedder,
the actual policy text) is a direct implementation of the decisions worked
out here. No new concepts were introduced in Prompt 3 or 4 that weren't
already decided in this planning pass — only the code that carries them out.
