ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON customers 
  USING(org_id = current_setting('app.tenant_id', true))
  WITH CHECK(org_id= current_setting('app.tenant_id', true));

-- ENABLE ROW LEVEL SECURITY turns the feature on for this table.
-- FORCE ROW LEVEL SECURITY makes the policy apply even to the table's owner (the migration role). Without it, your owner role would quietly skip the policy.
-- The policy has no TO <role> clause, so it binds every role, not just step06_connector.
-- current_setting('app.tenant_id', true) — the second true means "return NULL instead of erroring if it was never set," so an unconfigured connection just sees nothing, rather than crashing.

-- Part	Checks	Applies to
-- USING	Which existing rows you can touch	SELECT, UPDATE, DELETE
-- WITH CHECK	Which new or changed rows you can save	INSERT, UPDATE































