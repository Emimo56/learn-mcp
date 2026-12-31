INSERT INTO tenants (org_id, tier, database_binding_name) VALUES
	('org-acme-enterprise', 'dedicated', 'HYPERDRIVE_ENTERPRISE_ACME')
ON CONFLICT (org_id) DO NOTHING;