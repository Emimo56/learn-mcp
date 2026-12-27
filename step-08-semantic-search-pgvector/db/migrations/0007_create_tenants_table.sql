CREATE TABLE tenants (
	org_id TEXT PRIMARY KEY,
	tier TEXT NOT NULL CHECK (tier IN ('shared', 'dedicated')),
	database_binding_name TEXT NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);