# Step 08 — Prompt 5: search that cites or abstains

## Prompt 5 — search that cites or abstains

Original prompt (step README, instruction 5):

> Add search_sales_policy: embed the question, find the three nearest passages for the signed-in company only (inside the step 6 transaction with the company set, never from tool input), and return each with document, line and similarity. Below a threshold, return no passages, abstained: true and a message telling the model to say the policies don't cover it. Add find_products, which searches product descriptions by meaning for the company. Both read-only, with descriptions that tell the model to cite what it uses. Add a test that one company's search never returns another company's passage.

### Task 1 — Add `search_sales_policy` ✅ done — user added `import { embed } from "./embeddings";` and the `search_sales_policy` tool to src/index.ts (embeds the question, finds the 3 nearest passages for the signed-in company via forTenant/getPoolForOrg, abstains above a 0.6 cosine-distance threshold). Typecheck clean.

**Purpose:** the first real search-by-meaning tool. Embeds the question with the same model used for passages (Prompt 4, Task 7's rule), finds the nearest rules for the signed-in company only, and abstains instead of guessing when nothing is close enough.

**What to do:** register a new tool in `src/index.ts` using the existing `embed()`, `getPoolForOrg()` and `forTenant()` helpers, following the same shape as the other read-only tools already in that file (e.g. `answer_business_question`).

### Task 2 — Add `find_products` ✅ done — user added the `find_products` tool to src/index.ts (searches products.description_embedding by meaning via forTenant/getPoolForOrg, no abstain requirement for this one). Two paste errors were caught and fixed: a stray extra `},` closing registerTool's config object too early, and a missing `{ }` around `rows` in the forTenant destructuring. Typecheck clean after both fixes.

**Purpose:** the same idea applied to products: searching `description_embedding` by meaning instead of by exact name, for a request like "something for cold storage."

### Task 3 — Write citation-aware descriptions ✅ done — already satisfied by the descriptions written in Tasks 1 and 2 (`search_sales_policy`: "always cite the document and line you used"; `find_products`: "mention the product name you used"). No new code needed.

**Purpose:** both tools' descriptions must tell the model to cite the document/line (or product name) it used, not just return data — that's what makes an answer checkable later.

### Task 4 — Add the cross-tenant leak test ✅ done — user added `it("one company's policy search never returns another company's passage", ...)` to test/tenant-isolation.test.ts. Reads both companies' policy_passages content directly (independent ground truth), calls search_sales_policy as beta, and checks every returned passage matches beta's text and none matches acme's. Full suite run: 42/42 tests passing (up from 41; new test confirmed included).

**Purpose:** prove, with a real test, that one company's `search_sales_policy` call can never surface another company's passage — the single most important property of this step.

## Status: done — all 4 tasks complete

Summary of what Prompt 5 built:
- `search_sales_policy`: embeds the question, finds the 3 nearest sales-policy passages for the signed-in company only, abstains (returns `abstained: true` and no passages) above a 0.6 cosine-distance threshold, description tells the model to always cite document and line.
- `find_products`: embeds the query, finds up to 5 products by meaning over `description_embedding` for the signed-in company only, description tells the model to mention the product name used.
- Citation-aware descriptions: satisfied by the two tools' descriptions above — no separate code needed.
- Cross-tenant leak test in `test/tenant-isolation.test.ts`: compares search_sales_policy's returned passages against each company's actual policy content read straight from the database, confirming beta's search never surfaces acme's wording (and vice versa by construction, since the two policies' text never overlaps).

Typecheck: clean. Tests: 42/42 passing (full suite, including the new test).

Outstanding housekeeping item (unrelated to Prompt 5, already logged in NOTES.md): rotate the `step06_connector` Neon password once step 8 wraps up — it appeared again in this run's noisy pg-cloudflare teardown error output.

Next: Prompt 6 ("Let admins add documents" — `add_policy_document` admin-only tool).
