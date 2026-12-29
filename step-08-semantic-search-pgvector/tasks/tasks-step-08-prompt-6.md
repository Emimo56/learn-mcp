# Step 08 — Prompt 6: admin tool to add documents

## Prompt 6 — add_policy_document

Original prompt (step README, instruction 6):

> Add an admin-only add_policy_document tool that splits a document into one passage per rule, embeds the passages through the AI binding, and replaces the previous version of that document for the company in one transaction. Set the right annotations, and return a clear error for members and for documents that are too large.

### Task 1 — Role check: admin only ✅ done — `identity.role !== "admin" && identity.role !== "owner"` check at the top of the handler, returns a clear text error and touches no data, same pattern as `invite_member`/`remove_member`.

**Purpose:** letting any member rewrite the company's policy documents is a real-world mistake, not a hypothetical one — a member could (accidentally or not) overwrite the discount policy everyone else relies on.

**What to do:** at the top of the tool handler, check `identity.role === "admin"` (same pattern as other admin-only tools from step 7); return a clear error (not a generic 403) for anyone else, e.g. `"Only an admin can add or replace a policy document."`.

### Task 2 — Split the document into passages ✅ done — factored out `splitIntoPassages()` into `src/embeddings.ts`, imported by both `scripts/embed-policies.ts` (replacing its local `parsePassages`) and `add_policy_document` in `src/index.ts` (replacing an inline duplicate). First code given for this task had duplicated the splitting logic inline instead of sharing it — caught and fixed before marking done.

**Purpose:** reuse the same "one rule, one passage" splitting logic the `npm run embed` script already has (prompt 4, task 5) — don't duplicate it.

**What to do:** factor the splitting logic out of the embed script into a shared function (e.g. `splitIntoPassages(text): { line: number; content: string }[]`), imported by both the script and this tool.

**Explain:** this is the same "pull shared logic into one function" idea from step 7's `resolveTenant()` — a fix to how rules are split should only have to happen in one place.

### Task 3 — Embed and replace in one transaction ✅ done — all inside one `forTenant(pool, identity.tenant, async (client) => {...})` callback: upsert policy_documents (version bump via ON CONFLICT ... DO UPDATE ... RETURNING version), delete old passages, insert each freshly embedded passage. A mid-loop failure rolls back the whole transaction.

**Purpose:** "replacing the previous version" must be atomic — a caller should never see a document that's half-old, half-new passages.

**What to do:** inside `forTenant(pool, identity.tenant, async (client) => { ... })`:
1. Delete the existing passages for this `(org_id, document_id)`.
2. Bump `policy_documents.version`.
3. Insert the new passages, each freshly embedded via `embed()`.

**PRIMM — Predict:** if the embedding call for passage 7 of 10 throws partway through, what happens to passages 1–6 that were already inserted in this same transaction? (Answer: `forTenant()` rolls back the whole transaction, so the document keeps its old, complete version rather than ending up half-replaced.)

### Task 4 — Annotations ✅ done — `{ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }`, matching `remove_member`'s shape (a deliberate replace/delete, not an accidental one).

**Purpose:** this tool writes data and should be marked as such.

**What to do:** set `readOnlyHint: false`; decide with me whether `destructiveHint: true` fits (it replaces existing content, even though it's a deliberate, intended replacement, not an accidental deletion) — we'll settle this against how step 7 annotated similar replace-style tools.

### Task 5 — Size limit and its error ✅ done — `content: z.string().min(1).max(MAX_DOCUMENT_LENGTH)` (20,000 characters) on the input schema rejects an oversized document before any database or embedding call runs; a separate "No numbered rules found" error covers content with no numbered lines.

**Purpose:** an unbounded document could blow past the Worker's CPU/memory budget while embedding dozens of passages in one call.

**What to do:** pick a concrete limit (e.g. total characters or passage count) and return a clear, specific error when exceeded — not a generic timeout or an opaque 500.

## Status: done — all 5 tasks complete

Summary of what Prompt 6 built:
- `add_policy_document` (admin only): splits a document into one passage per numbered rule, embeds each through the `AI` binding, and replaces the previous version of that document for the signed-in company — all inside one `forTenant` transaction, so a failure partway through leaves the old document untouched.
- `splitIntoPassages()` extracted into `src/embeddings.ts` and shared by both the tool and `scripts/embed-policies.ts`, replacing a near-duplicate that the first draft of this task had introduced.
- A 20,000-character limit on the `content` input, enforced by the Zod schema itself (fails before any work starts), plus a distinct error when a document has no numbered rules at all.
- Annotations: `readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false`.

Typecheck: clean. Tests: 42/42 passing (the automated suite doesn't call `add_policy_document` directly — its behaviour was checked by code review against the server's existing admin-tool and transaction conventions, and typecheck/tests confirm nothing else broke).

Outstanding manual verification (deferred, by agreement, to Prompt 8's deploy-and-test step): exercising `add_policy_document` live — valid call, member-role rejection, oversized-content rejection — through a real client once the server is deployed. The MCP Inspector route was attempted this session but blocked by local environment issues (a `vite.config.ts` mix-up, now fixed, and then an OAuth/Inspector-UI setup question); rather than keep troubleshooting tooling, we agreed to verify this tool for real at Prompt 8, alongside the other Claude/ChatGPT testing that step already plans.

Outstanding housekeeping item (unrelated, already logged in NOTES.md): rotate the `step06_connector` Neon password once step 8 wraps up.

Next: Prompt 7 (retrieval eval: `evals/retrieval.json`, `npm run eval:retrieval`, CI gate, hybrid search experiment).
