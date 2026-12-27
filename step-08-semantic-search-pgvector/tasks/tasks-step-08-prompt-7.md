# Step 08 — Prompt 7: measure retrieval

## Prompt 7 — evals/retrieval.json

Original prompt (step README, instruction 7):

> Create evals/retrieval.json with twelve questions, six per company: five that the policies answer and one off-topic question, each with the expected document and line or "abstain". Add npm run eval:retrieval to report found-in-the-top-three and correct abstentions, run it with the real model, and tune the threshold. Make CI run it with the test embedder and fail if either number drops. Then try search by words beside search by meaning for three product-code questions, and add hybrid search only if the question set shows it helps.

### Task 1 — Write the 12-question set

**Purpose:** a fixed, written-down answer key is what turns "the demo looked fine" into a real measurement (practice question 3).

**What to do:** in `evals/retrieval.json`, write 12 entries, 6 per company — 5 real questions the policies answer (each with the expected `{ documentId, line }`), 1 off-topic question expecting `"abstain"`.

**Manual instructions for you:** read all 12 questions once drafted and confirm each expected answer actually matches the policy text from prompt 4 — this file is the ground truth the whole eval trusts, so an error here hides a real bug instead of catching one.

### Task 2 — `npm run eval:retrieval`

**Purpose:** turn the question set into a number you can watch over time.

**What to do:** write a script that, for each question: calls `search_sales_policy` (or the underlying query directly), checks whether the expected `{documentId, line}` is in the top 3 ("found-in-top-3"), or whether an expected `"abstain"` actually abstained, and prints two summary numbers: found-in-top-3 rate and correct-abstention rate.

### Task 3 — Run with the real model and tune the threshold

**Purpose:** the threshold from prompt 5/task 2 was a placeholder — this is where it gets a real number behind it.

**What to do:** run `npm run eval:retrieval` with the real bge-m3 embedder (not the test embedder), try a few threshold values, and keep the one that finds real answers while still abstaining on the off-topic questions (practice question 13 — don't just drop it to zero and never abstain).

**Manual instructions for you:** note the chosen threshold and both final numbers in `NOTES.md` — the submission checklist requires this.

### Task 4 — CI with the test embedder

**Purpose:** CI has no network access and no Cloudflare login, so it must run the eval against the deterministic test embedder (prompt 4, task 3), not the real model.

**What to do:** wire `npm run eval:retrieval` (or a CI-specific variant) into the CI workflow, using `EMBEDDER=test`, and make the job fail if either number drops versus a committed baseline.

**Explain:** the test embedder won't give the *same* found-in-top-3 rate as the real model — that's fine. CI isn't checking "is retrieval good", it's checking "did this change make it *worse than before*" using a deterministic, reproducible substitute.

### Task 5 — Try hybrid search for product codes, only if it helps

**Purpose:** embeddings are bad at exact codes like `SKU-4471-B` (practice question 5) — but you add complexity only when measured, not by instinct.

**What to do:**
1. Add 3 product-code questions to a test set (or extend the eval).
2. Try plain Postgres full-text search (`tsvector`/`tsquery`) alongside the existing meaning search for those 3 questions.
3. Compare results with and without it; only merge the hybrid approach if the question set actually shows it helps (don't add it "just in case").

## Status: not started
