# Step 08 — Prompt 7: measure retrieval

## Prompt 7 — evals/retrieval.json

Original prompt (step README, instruction 7):

> Create evals/retrieval.json with twelve questions, six per company: five that the policies answer and one off-topic question, each with the expected document and line or "abstain". Add npm run eval:retrieval to report found-in-the-top-three and correct abstentions, run it with the real model, and tune the threshold. Make CI run it with the test embedder and fail if either number drops. Then try search by words beside search by meaning for three product-code questions, and add hybrid search only if the question set shows it helps.

### Task 1 — Write the 12-question set ✅ done — `evals/retrieval.json` created with 12 entries (6 per company: 5 real questions with `{documentId, line}` expectations against the actual policy text, 1 off-topic question expecting `"abstain"` each). Each entry carries `company` (readable label) and `orgId` (real tenant used to sign in) — confirmed this isn't a tenancy-rule violation, since `orgId` only selects which test identity to sign in as, never a `search_sales_policy` tool argument. User confirmed expected lines checked against the policy files.

### Task 2 — `npm run eval:retrieval` ✅ done — `scripts/eval-retrieval.ts` created: reads `evals/retrieval.json`, embeds each question (real Workers AI REST call, or the deterministic test embedder when `EMBEDDER=test`), queries `policy_passages` directly (plain `DATABASE_URL`, with `set_config('app.tenant_id', ...)` per transaction — the same RLS mechanism as `forTenant`, just hand-written since this is a plain Node script, not the Worker), and reports found-in-top-3 and correct-abstention rates. `ABSTAIN_THRESHOLD` extracted from `search_sales_policy` into a shared exported constant in `src/embeddings.ts` so the tool and the eval use the same number. Added `"eval:retrieval"` to `package.json`.

**Known limitation, flagged by the user and deliberately left as-is:** this script connects with one plain `DATABASE_URL`, not `getPoolForOrg`'s tenant router, so it can only reach shared-tier companies — a dedicated-tier company's database lives behind a Cloudflare Hyperdrive binding that doesn't exist outside a running Worker. A guard now throws a clear error if `retrieval.json` ever includes a dedicated-tier `orgId` (checked via the `tenants.tier` column), rather than silently querying the wrong database. **Revisit if a dedicated-tier company's questions are ever added to this eval** — would need either real tenant routing in this script, or restricting the eval to run only shared-tier retrieval checks by design.

Confirmed first with `EMBEDDER=test` (0/10 found, 2/2 "abstained" — but meaningless, since the test-embedded question was compared against real-bge-m3-embedded passages, exactly practice question 1's scenario: different models, incomparable vectors).

### Task 3 — Run with the real model and tune the threshold ✅ done — ran `npm run eval:retrieval` (real model) at the placeholder threshold (0.6): 10/10 found-in-top-3, but 0/2 correct abstentions (threshold too lenient). Probed real cosine distances for all 12 questions with a throwaway script (written to the scratchpad, then copied into `scripts/` temporarily to resolve `node_modules`, then deleted — never committed): real matches ranged 0.2084–0.3261, abstain cases were 0.4420 and 0.5031. Set `ABSTAIN_THRESHOLD = 0.4` (comment records the measured gap). Re-ran: 10/10 found-in-top-3 (100%), 2/2 correct abstentions (100%). Typecheck clean, full test suite still 42/42.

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

### Task 4 — CI with the test embedder ✅ done — `scripts/eval-retrieval-ci.ts` created (hardcoded to the deterministic test embedder, no network/Cloudflare login needed): replaces `sales-policy` passages with test vectors and runs all 12 question queries inside one transaction, then always `ROLLBACK`s, so real data is never actually changed even if the script fails midway. Baseline measured and committed in `evals/retrieval-ci-baseline.json` (foundInTop3=4/10, correctAbstentions=0/2 — expected to be far from 100%, since the test embedder isn't semantically meaningful; the point is catching a future *drop* below this floor, not measuring quality). Verified the rollback actually works: re-ran the real-model eval afterward and confirmed it was still 10/10, 2/2 — untouched. `.github/workflows/step-08-ci.yml` created (scoped to `step-08-semantic-search-pgvector/**` paths, runs typecheck/test/eval:retrieval:ci). User added the `STEP08_DATABASE_URL` GitHub Actions secret by hand. Not yet verified by an actual CI run (needs a push, which stays in GitHub Desktop).

**Purpose:** CI has no network access and no Cloudflare login, so it must run the eval against the deterministic test embedder (prompt 4, task 3), not the real model.

**What to do:** wire `npm run eval:retrieval` (or a CI-specific variant) into the CI workflow, using `EMBEDDER=test`, and make the job fail if either number drops versus a committed baseline.

**Explain:** the test embedder won't give the *same* found-in-top-3 rate as the real model — that's fine. CI isn't checking "is retrieval good", it's checking "did this change make it *worse than before*" using a deterministic, reproducible substitute.

### Task 5 — Try hybrid search for product codes, only if it helps ✅ done — measured all three approaches before touching any code:
  - **Semantic search alone**: inconsistent and unconfident — ranks #1, #3 and #7 across the 3 SKU-code questions (would miss the #7 one entirely, since `find_products` only returns the top 5), and even its best matches scored much lower confidence (distance 0.58–0.72) than genuinely close matches elsewhere in this step (policy matches topped out at 0.33). First measured this against products with no embeddings at all (a real gap found and fixed — see `scripts/embed-products.ts` below — no script had ever populated `description_embedding`), which wrongly looked like a clean 0/3; re-measured with real embeddings for the honest result above. Confirms the learner's own prediction and practice question 5, just not as starkly as the first (invalid) measurement suggested.
  - **Full-text search on the whole question** (`plainto_tsquery`): 0/3 — root cause found via `to_tsvector`/`plainto_tsquery` debug: `plainto_tsquery` ANDs every word, so words like "do"/"have"/"in"/"stock" (never present in a product's name/sku) make the whole query unmatchable, regardless of whether the code itself tokenizes correctly (it does).
  - **Extract the code pattern, then exact lookup**: 3/3 — this is what measurably helps.

  Merged into `find_products`: a regex (`/SKU-\d{3,5}-[A-Z]/i`) extracts a code from the query; on an exact `sku` match it returns immediately (skipping the embedding call entirely); otherwise falls through to the existing semantic search unchanged. Added a `sku` column via `db/migrations/0012_add_product_sku.sql` (10 codes, matched by product name across both companies, same pattern migration 0011 used for `description`). Verified through the real tool (a temporary test, run once then deleted) that `find_products` now finds "USB Cable" by `SKU-4471-B`. Typecheck clean, full suite 42/42 passing throughout.

**Purpose:** embeddings are bad at exact codes like `SKU-4471-B` (practice question 5) — but you add complexity only when measured, not by instinct.

**What to do:**
1. Add 3 product-code questions to a test set (or extend the eval).
2. Try plain Postgres full-text search (`tsvector`/`tsquery`) alongside the existing meaning search for those 3 questions.
3. Compare results with and without it; only merge the hybrid approach if the question set actually shows it helps (don't add it "just in case").

## Status: done — all 5 tasks complete

Summary of what Prompt 7 built:
- `evals/retrieval.json`: 12 questions, 6 per company, each with an expected `{documentId, line}` or `"abstain"`, checked by hand against the real policy text.
- `scripts/eval-retrieval.ts` + `npm run eval:retrieval`: real-model or test-embedder retrieval measurement. Real-model run, tuned: found-in-top-3 10/10 (100%), correct-abstentions 2/2 (100%), threshold 0.4.
- `ABSTAIN_THRESHOLD` and `splitIntoPassages` shared via `src/embeddings.ts`, used by both the server and the eval scripts.
- `scripts/eval-retrieval-ci.ts` + `npm run eval:retrieval:ci`: CI-safe variant (test embedder only, all changes inside one rolled-back transaction, never touches real data) with a committed baseline (`evals/retrieval-ci-baseline.json`: 4/10, 0/2 — a floor, not a quality score).
- `.github/workflows/step-08-ci.yml`: runs typecheck/test/eval:retrieval:ci on push/PR touching this step, using a `STEP08_DATABASE_URL` GitHub secret the user added by hand.
- `db/migrations/0012_add_product_sku.sql` + hybrid search in `find_products`: measured semantic search (inconsistent, ranks #1/#3/#7 — would miss one of three) and naive full-text search (0/3, broken by `plainto_tsquery`'s AND semantics) against a code-extraction-then-exact-lookup approach (3/3, always rank #1) before merging; only the measured-to-help approach was kept. Also found and fixed a real gap while measuring this: no script had ever embedded products (`scripts/embed-products.ts` added), so the first semantic-search measurement was against empty data and wrongly looked like a clean 0/3.

Typecheck: clean throughout. Tests: 42/42 passing throughout (plus one temporary verification test, run once and removed).

Known limitation (documented, not yet needed): `eval-retrieval.ts`/`eval-retrieval-ci.ts` can't evaluate a dedicated-tier company — see Task 2's note and `LESSON-PROGRESS.md`.

Not yet verified: an actual GitHub Actions run (needs a push, which the user does in GitHub Desktop).

Next: Prompt 8 (indexes/EXPLAIN, cost estimate, deploy, cross-client testing) — the last prompt of step 8.
