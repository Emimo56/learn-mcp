# Forced row-level security, line by line

From `db/migrations/0011_pgvector_policies_and_products.sql`:

```sql
ALTER TABLE policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_documents FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON policy_documents
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
```

**`ENABLE ROW LEVEL SECURITY`** — turns RLS on for this table. Without it, Postgres ignores any policy created below — the table stays fully open.

**`FORCE ROW LEVEL SECURITY`** — by default Postgres exempts the table's *owner* from its own RLS policies, even with RLS enabled. Since migrations and this Worker's `DATABASE_URL` connect as the owner role, that exemption would let the owner read every company's rows — a silent bypass. `FORCE` closes that gap: the policy applies to everyone, owner included.

**`CREATE POLICY tenant_isolation ON policy_documents`** — defines a named policy attached to the table. A table can have more than one; this is the only one needed here.

**`USING (org_id = current_setting('app.tenant_id', true))`**
- `USING` controls which *existing* rows a query may even see — applies to `SELECT`, `UPDATE`, `DELETE`.
- `current_setting('app.tenant_id', true)` reads a per-transaction setting — the company id `forTenant()` sets via `set_config('app.tenant_id', orgId, true)` at the start of each transaction.
- The second argument (`true`) means "return `NULL` instead of erroring if it was never set" — so a connection that forgot to set the tenant just sees zero rows, rather than crashing.
- Net effect: a row is visible only if its `org_id` matches whatever company the current transaction is running as.

**`WITH CHECK (org_id = current_setting('app.tenant_id', true))`**
- The write-side twin of `USING` — applies to `INSERT` and `UPDATE`, and checks the row *being written*, not an existing one.
- Same condition: a new or changed row is only allowed to save if its `org_id` matches the transaction's tenant setting.
- This is what stops a query running as company B from `INSERT`-ing a row claiming `org_id = 'company-A'` — `USING` alone wouldn't catch that, since it's a write, not a read.

**Why both are needed:** `USING` protects *reading* someone else's rows; `WITH CHECK` protects *claiming* someone else's identity when writing a row. A query could satisfy one and violate the other, so RLS needs both halves to actually close the tenant boundary.

---

## What is `step06_connector`, and why does one branch need two roles?

### What is `step06_connector`?

A dedicated Postgres role, created by migration `0003_create_connector_role.sql`:

```sql
CREATE ROLE step06_connector WITH LOGIN NOBYPASSRLS;
GRANT CONNECT ON DATABASE neondb TO step06_connector;
GRANT USAGE ON SCHEMA public TO step06_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON customers, categories, products, orders, order_items TO step06_connector;
```

- **`NOBYPASSRLS`** — explicitly denies this role the ability to skip row-level security, no matter what.
- It only gets `SELECT`/`INSERT`/`UPDATE`/`DELETE` on the specific business tables — no `TRUNCATE`, no `DROP`, no `ALTER`, nothing that changes schema.
- This is the role the Worker actually connects as, via Hyperdrive, for every real request — "the connector," i.e. what connects the running app to the database.

### Why one branch needs two roles

Because the two jobs need **opposite** permissions:

| | `neondb_owner` | `step06_connector` |
|---|---|---|
| Used for | Migrations (DDL) — creating tables, adding columns, RLS policies | Every live request the Worker makes |
| Can it skip RLS? | **Yes** — Neon's default owner role carries the `BYPASSRLS` attribute (a stronger, separate flag from just "being the table owner") | **No** — created `NOBYPASSRLS` |
| Can it change schema? | Yes — needs to, to run migrations | No — only reads/writes rows |

**The key fact, learned the hard way earlier in this project:** `FORCE ROW LEVEL SECURITY` only cancels the *default owner exemption* from RLS. It does **not** override an explicit `BYPASSRLS` role attribute, which is a separate, stronger mechanism. Neon's default `neondb_owner` role has `BYPASSRLS` set — so even with `FORCE ROW LEVEL SECURITY` on every table, connecting as `neondb_owner` still skips RLS entirely. That's exactly the bug that happened when `HYPERDRIVE` was briefly set up with owner credentials: real rows crossed tenant boundaries, not because `FORCE` didn't work, but because `BYPASSRLS` sits above it.

So the split isn't arbitrary — it's the only way to have **both** things at once: an owner role powerful enough to run migrations (which must be able to touch every company's rows to add a column, say), and a connector role weak enough that RLS can actually be trusted to hold at runtime.
