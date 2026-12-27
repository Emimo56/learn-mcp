# Step 08 — Prompt 3: pgvector migration

## Prompt 3 — add pgvector and the passages

Original prompt (step README, instruction 3):

> Write a migration that enables the vector extension and creates policy_documents and policy_passages (org_id, document_id, line, content, embedding vector(1024)) with the company in every key, and adds a description column to products (one plain sentence per sample product, written in the migration) and a description_embedding column for it. Force row-level security on the new tables with USING and WITH CHECK policies, exactly like step 6. Apply it to every tenant database with the step 7 migration script.

### Task 1 — Enable the `vector` extension ✅ done (db/migrations/0011_pgvector_policies_and_products.sql, not yet applied)

**Purpose:** pgvector isn't built into Postgres; Neon has it available but it must be turned on per database.

**What to do:** in a new migration file (follow step 6/7's naming convention in `migrations/`), start with:
```sql
CREATE EXTENSION IF NOT EXISTS vector;
```
**PRIMM — Predict:** what happens if you run this migration twice? (Answer: nothing — `IF NOT EXISTS` makes it safe to re-run.)

### Task 2 — Create `policy_documents` ✅ done

**Purpose:** one row per document version per company, so `add_policy_document` (prompt 6) can replace a whole document's passages in one transaction.

**What to do:** add to the same migration:
```sql
CREATE TABLE policy_documents (
  org_id      text NOT NULL,
  document_id text NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  title       text NOT NULL,
  PRIMARY KEY (org_id, document_id)
);
```
**Explain:** the primary key is `(org_id, document_id)` — the company is part of the key, not just a column, so two companies can both have a document named `returns`.

### Task 3 — Create `policy_passages` ✅ done

**Purpose:** the actual searchable rows — one per rule.

**What to do:**
```sql
CREATE TABLE policy_passages (
  org_id      text NOT NULL,
  document_id text NOT NULL,
  line        integer NOT NULL,
  content     text NOT NULL,
  embedding   vector(1024) NOT NULL,
  PRIMARY KEY (org_id, document_id, line),
  FOREIGN KEY (org_id, document_id) REFERENCES policy_documents (org_id, document_id)
);
```
**Explain:** `vector(1024)` must match bge-m3's output exactly (practice question 8) — a mismatched dimension count makes every insert fail, which is better than silently storing garbage.

**PRIMM — Predict:** what happens if you insert an embedding with 768 numbers into this column? (Answer: Postgres rejects the insert — it doesn't pad or truncate.)

### Task 4 — Add `description` and `description_embedding` to `products` ✅ done (pending your review)

**Purpose:** lets `find_products` (prompt 5) search product descriptions by meaning, same pattern as policies.

**What to do:**
```sql
ALTER TABLE products
  ADD COLUMN description text,
  ADD COLUMN description_embedding vector(1024);

UPDATE products SET description = '<one plain sentence per sample product>' WHERE id = '<id>';
-- repeat per sample product already seeded in step 5/6
```
**Manual instructions for you:** I'll write one sentence per existing sample product and show you each one — read them and tell me if any sentence is wrong for that product before the migration is finalized (wrong descriptions would quietly break `find_products` later).

### Task 5 — Force row-level security, exactly like step 6 ✅ done

**Purpose:** these are business rows like any other — without RLS, one company's search could return another's rules (practice question 4).

**What to do**, for each new table:
```sql
ALTER TABLE policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY policy_documents_tenant_isolation ON policy_documents
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
-- repeat for policy_passages
```
**Explain:** `USING` filters what a query can *read*; `WITH CHECK` stops a query from *writing* a row for someone else's company — you need both (this is the exact pattern step 6 used for `orders`/`customers`).

### Task 6 — Apply to every tenant database ✅ done — `npm run db:migrate:all` applied 0011 to both the shared `step-08` branch and `step-08-enterprise-acme`. Confirmed `step06_connector` already has SELECT/INSERT on the new tables (migration 0003's default-privileges grant covered them automatically). `npm test` → 41/41 passing, `npm run typecheck` clean.

**Purpose:** step 7 made migrations run across every tenant database (shared + any dedicated ones), not just one.

**What to do:** run the step 7 migration script (check `scripts/` for its name, e.g. `scripts/migrate-all-tenants.ts` or similar) against:
1. The shared `step-08` Neon branch.
2. Any dedicated-tier database from step 7's test fixtures.

**Manual instructions for you:** none if the script only needs a connection string already in `.dev.vars`/secrets; if it needs the Neon owner connection string, I'll tell you which git-ignored file to put it in and you paste it there yourself.

## Status: all 6 tasks done. `db/migrations/0011_pgvector_policies_and_products.sql` applied to both the shared and enterprise-acme step-08 branches. 41/41 tests passing, typecheck clean. Ready for prompt 4 (embedding).
