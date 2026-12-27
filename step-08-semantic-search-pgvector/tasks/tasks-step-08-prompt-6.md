# Step 08 — Prompt 6: admin tool to add documents

## Prompt 6 — add_policy_document

Original prompt (step README, instruction 6):

> Add an admin-only add_policy_document tool that splits a document into one passage per rule, embeds the passages through the AI binding, and replaces the previous version of that document for the company in one transaction. Set the right annotations, and return a clear error for members and for documents that are too large.

### Task 1 — Role check: admin only

**Purpose:** letting any member rewrite the company's policy documents is a real-world mistake, not a hypothetical one — a member could (accidentally or not) overwrite the discount policy everyone else relies on.

**What to do:** at the top of the tool handler, check `identity.role === "admin"` (same pattern as other admin-only tools from step 7); return a clear error (not a generic 403) for anyone else, e.g. `"Only an admin can add or replace a policy document."`.

### Task 2 — Split the document into passages

**Purpose:** reuse the same "one rule, one passage" splitting logic the `npm run embed` script already has (prompt 4, task 5) — don't duplicate it.

**What to do:** factor the splitting logic out of the embed script into a shared function (e.g. `splitIntoPassages(text): { line: number; content: string }[]`), imported by both the script and this tool.

**Explain:** this is the same "pull shared logic into one function" idea from step 7's `resolveTenant()` — a fix to how rules are split should only have to happen in one place.

### Task 3 — Embed and replace in one transaction

**Purpose:** "replacing the previous version" must be atomic — a caller should never see a document that's half-old, half-new passages.

**What to do:** inside `forTenant(pool, identity.tenant, async (client) => { ... })`:
1. Delete the existing passages for this `(org_id, document_id)`.
2. Bump `policy_documents.version`.
3. Insert the new passages, each freshly embedded via `embed()`.

**PRIMM — Predict:** if the embedding call for passage 7 of 10 throws partway through, what happens to passages 1–6 that were already inserted in this same transaction? (Answer: `forTenant()` rolls back the whole transaction, so the document keeps its old, complete version rather than ending up half-replaced.)

### Task 4 — Annotations

**Purpose:** this tool writes data and should be marked as such.

**What to do:** set `readOnlyHint: false`; decide with me whether `destructiveHint: true` fits (it replaces existing content, even though it's a deliberate, intended replacement, not an accidental deletion) — we'll settle this against how step 7 annotated similar replace-style tools.

### Task 5 — Size limit and its error

**Purpose:** an unbounded document could blow past the Worker's CPU/memory budget while embedding dozens of passages in one call.

**What to do:** pick a concrete limit (e.g. total characters or passage count) and return a clear, specific error when exceeded — not a generic timeout or an opaque 500.

## Status: not started
