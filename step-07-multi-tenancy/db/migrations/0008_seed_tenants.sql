INSERT INTO tenants (org_id, tier, database_binding_name) VALUES
	('org-acme-matrix', 'shared', 'HYPERDRIVE'),
	('org-beta-matrix', 'shared', 'HYPERDRIVE'),
	('demo', 'shared', 'HYPERDRIVE'),
	('27OqfeP5QzbeGolKRVocupxv7OZ7maKH', 'shared', 'HYPERDRIVE'),
	('ZrMewExKxmP724CdgpzN2cAGlX6IDU8w', 'shared', 'HYPERDRIVE')
ON CONFLICT (org_id) DO NOTHING;