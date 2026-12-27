# Step 08 — Prompt 5: search that cites or abstains

## Prompt 5 — search_sales_policy and find_products

Original prompt (step README, instruction 5):

> Add search_sales_policy: embed the question, find the three nearest passages for the signed-in company only (inside the step 6 transaction with the company set, never from tool input), and return each with document, line and similarity. Below a threshold, return no passages, abstained: true and a message telling the model to say the policies don't cover it. Add find_products, which searches product descriptions by meaning for the company. Both read-only, with descriptions that tell the model to cite what it uses. Add a test that one company's search never returns another company's passage.

### Task 1 — `search_sales_policy`: embed and query

**Purpose:** the core retrieval query — nearest passages, inside the tenant's own transaction.

**What to do:**
1. Validate the tool's `question` input with a Zod schema.
2. Inside `forTenant(pool, identity.tenant, async (client) => { ... })`, embed the question with `embed()`, then query:
```sql
SELECT document_id, line, content, embedding <=> $1 AS distance
FROM policy_passages
ORDER BY embedding <=> $1
LIMIT 3;
```
(RLS, already forced per prompt 3, restricts this to the caller's own `org_id` automatically — no `WHERE org_id = ...` needed, which is the whole point of forcing it.)

**PRIMM — Predict:** before running it, guess what `ORDER BY embedding <=> $1` does if `$1` is the question's own embedding vector. (Answer: sorts rows from "most similar in meaning" to "least".)

### Task 2 — Threshold and abstain

**Purpose:** below some similarity, the top 3 results are not actually relevant — returning them as if they answered the question would be worse than admitting nothing fits (practice question 2).

**What to do:**
1. Convert `distance` to a similarity measure (e.g. `1 - distance` for cosine).
2. If the best result's similarity is below the agreed threshold (start with a number from the book/field guide, tune later in prompt 7), return `{ abstained: true, message: "The company's policies don't cover this — say so plainly." }` instead of passages.
3. Otherwise return up to three `{ documentId, line, similarity }` results.

**Explain:** the threshold is a *measured* trade-off (practice question 13) — don't hardcode a guess and move on; prompt 7 is where it actually gets tuned against a question set.

### Task 3 — `find_products`

**Purpose:** same meaning-based search, applied to `products.description_embedding` instead of policy passages.

**What to do:** same pattern as Task 1 — embed the query text, `forTenant()`, `ORDER BY description_embedding <=> $1 LIMIT <n>`, scoped by RLS automatically.

### Task 4 — Annotations and descriptions

**Purpose:** per AGENTS.md, both tools are `readOnlyHint: true`, and their descriptions are prompts for the model, not documentation for you.

**What to do:**
1. Set `readOnlyHint: true`, `destructiveHint: false` on both tools.
2. Write each tool's description to explicitly tell the model to cite the document and line it used, and to say plainly when the result is an abstention.

### Task 5 — The cross-tenant test

**Purpose:** this is the step's required tenant-isolation proof (submission checklist item), and it's the single most important test in this step.

**What to do:** reuse the Acme/Beta pattern from step 7's `tenant-isolation.test.ts`:
1. Connect as company A, call `search_sales_policy` with a question that matches one of company B's *distinctive* rules (the different discount limit from prompt 4, task 4, is exactly why that difference was written in).
2. Assert the result never contains company B's passage — either it abstains, or it returns only company A's own (possibly less relevant) content.
3. Repeat for `find_products` with a product description unique to one company.

**PRIMM — Investigate:** before writing the assertion, predict what a *broken* version of this test would look like if RLS weren't forced on `policy_passages` — what wrong passage would leak through, and why would it look almost right (practice question 4)?

## Status: not started
