# Prompt 3 — the pgvector migration: code, purpose, and meaning

Prompt 3 wrote and applied `db/migrations/0011_pgvector_policies_and_products.sql`
against both Neon branches (`step-08` and `step-08-enterprise-acme`). For the
line-by-line breakdown of the RLS block specifically, see `rls-notes.md` —
this file covers the rest of the migration.

---

## Enabling the extension

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

**Purpose:** turns on pgvector itself — without this, Postgres has no
`vector(n)` column type and no `<=>`/`<->`/`<#>` distance operators.
**`IF NOT EXISTS`:** makes this line safe to re-run, the same idempotency
convention every other migration in `db/migrations/` already follows.

---

## `policy_documents`

```sql
CREATE TABLE policy_documents(
    org_id text NOT NULL,
    document_id text NOT NULL,
    version integer NOT NULL DEFAULT 1,
    title text NOT NULL,
    PRIMARY KEY (org_id, document_id)
);
```

**Purpose:** one row per document *version*, per company — e.g. "Acme's
returns policy."

**Why `org_id` is part of the primary key, not just a column:** so two
different companies can each have their own document with the same
`document_id` (say, both call theirs `"returns"`) without colliding — the
primary key is the *pair*, not `document_id` alone.

---

## `policy_passages`

```sql
CREATE TABLE policy_passages(
    org_id text NOT NULL,
    document_id text NOT NULL,
    line integer NOT NULL,
    content text NOT NULL,
    embedding vector(1024) NOT NULL,
    PRIMARY KEY (org_id, document_id, line),
    FOREIGN KEY (org_id, document_id) REFERENCES policy_documents (org_id, document_id)
);
```

**Purpose:** one row per rule/passage (see `notes-prompt-2.md` for why one
passage per rule, never a fixed-size chunk) — this is what search tools
actually query against.

**`line`:** lets a citation point to an exact location ("document X, line 3")
instead of a vague "somewhere in this document."

**`embedding vector(1024)`:** the column type pgvector adds. `1024` must
match bge-m3's output exactly — Postgres rejects an insert of any other
length outright; it doesn't pad or truncate to fit (confirmed in Prompt 4,
Task 2's `embed()` function, which fails loudly on a mismatch even before
Postgres would).

**The `FOREIGN KEY (org_id, document_id)`:** a *composite* foreign key —
matches `policy_documents`'s composite primary key, so a passage can't
reference a document that doesn't exist, or (just as important) a document
that belongs to a *different* company than the passage claims.

---

## Adding product descriptions

```sql
ALTER TABLE products
    ADD COLUMN description text,
    ADD COLUMN description_embedding vector(1024);
```

**Purpose:** lets `find_products` (a later prompt) search products by meaning
too ("something to hold pens on my desk" → Desk Organizer), not just by exact
name match.

The migration then fills in a one-sentence `description` for every seeded
product name (Desk Organizer, Office Chair, Desk Lamp, USB Cable, Wireless
Mouse, Backpack, Water Bottle, Notebook, Pen, Sticky Notes, plus the test
products), matched by `name`, since the same product names repeat across every
seeded company:

```sql
UPDATE products SET description = '...' WHERE name = 'Desk Organizer';
```

**`description_embedding`** stays `NULL` after this migration — it's filled
in by Prompt 4's embed script, not by SQL. The migration's job is only to add
the column and the plain-text descriptions it will be computed from.

---

## Row-level security on the new tables

Both `policy_documents` and `policy_passages` get the identical forced-RLS
pattern already used on every business table since
`db/migrations/0004_row_level_security.sql`. See `rls-notes.md` for the full
line-by-line explanation of `ENABLE`/`FORCE ROW LEVEL SECURITY` and the
`USING`/`WITH CHECK` policy clauses — the SQL here is the same shape, just
applied to these two new tables.

---

## Why `step06_connector` needed no extra `GRANT`

Migration `0003_create_connector_role.sql` (from step 7) set up:

```sql
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO step06_connector;
```

**What this means:** `ALTER DEFAULT PRIVILEGES` doesn't grant anything on
*existing* tables — it sets a standing rule that applies automatically to any
table created *after* this point, in this schema. Because `policy_documents`
and `policy_passages` were created after this rule was already in place,
`step06_connector` automatically got `SELECT`/`INSERT`/`UPDATE`/`DELETE` on
them with no separate `GRANT` statement needed in the Prompt 3 migration.

---

## Running the migration

```bash
npm run db:migrate:all
```

**Purpose:** applies the migration file against *both* Neon branches —
`step-08` (shared tier) and `step-08-enterprise-acme` (the dedicated tier) —
using the same `scripts/migrate-all-tenants.ts` script that every step from 5
onward uses, so a schema change never has to be applied by hand per branch.

**Confirmed after running:** `npm run typecheck` stayed clean (this migration
is pure SQL, no `.ts` files touched) and `npm test` → 41/41 tests still
passing.
