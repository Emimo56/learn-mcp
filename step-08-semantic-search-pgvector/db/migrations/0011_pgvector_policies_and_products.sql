-- Enables pgvector. IF NOT EXISTS makes this safe to re-run (idempotent),
-- same convention as every other migration in db/migrations/.
CREATE EXTENSION IF NOT EXISTS vector;

-- One row per document version, per company. org_id is part of the primary
-- key (not just a column) so two companies can each have their own
-- "returns" document without colliding.
CREATE TABLE policy_documents(
	org_id text NOT NULL,
	document_id text NOT NULL,
	version integer NOT NULL DEFAULT 1,
	title text NOT NULL,
	PRIMARY KEY (org_id, document_id)
);

-- One row per rule (one passage per rule, never a fixed-size chunk — see
-- Prompt 2, Task 1/2). vector(1024) must match bge-m3's output exactly:
-- Postgres rejects an insert of any other length rather than padding or
-- truncating it (Prompt 2, Task 4).
CREATE TABLE policy_passages(
	org_id text NOT NULL,
	document_id text NOT NULL,
	line integer NOT NULL,
	content text NOT NULL,
	embedding vector(1024) NOT NULL,
	PRIMARY KEY (org_id, document_id, line),
	FOREIGN KEY (org_id, document_id) REFERENCES policy_documents (org_id, document_id)
);

-- One plain sentence per sample product (written here, in the migration, as
-- the prompt asks), plus the column that will hold its embedding once
-- prompt 4's embed script runs. Matched by name, since the same product
-- names repeat across every seeded company.
ALTER TABLE products
	ADD COLUMN description text,
	ADD COLUMN description_embedding vector(1024);

UPDATE products SET description = 'A small desktop tray for holding pens, paper clips and other loose office supplies.' WHERE name = 'Desk Organizer';
UPDATE products SET description = 'An adjustable chair with armrests and lumbar support for sitting at a desk all day.' WHERE name = 'Office Chair';
UPDATE products SET description = 'An LED lamp that clips or stands on a desk to light up close work.' WHERE name = 'Desk Lamp';
UPDATE products SET description = 'A cable for charging a phone or connecting a device to a computer.' WHERE name = 'USB Cable';
UPDATE products SET description = 'A battery-powered mouse that connects to a computer without a cord.' WHERE name = 'Wireless Mouse';
UPDATE products SET description = 'A padded bag with shoulder straps for carrying a laptop and other items.' WHERE name = 'Backpack';
UPDATE products SET description = 'A reusable bottle for carrying drinking water through the day.' WHERE name = 'Water Bottle';
UPDATE products SET description = 'A bound set of blank pages for handwritten notes.' WHERE name = 'Notebook';
UPDATE products SET description = 'A handheld writing instrument that uses ink.' WHERE name = 'Pen';
UPDATE products SET description = 'A small pad of sheets with light adhesive on one edge, for short reminders stuck to a surface.' WHERE name = 'Sticky Notes';
UPDATE products SET description = 'A sample product used for testing this server, with no real-world description.' WHERE name LIKE 'Test Product A%' OR name LIKE 'Test Product B%';

-- Forced RLS on both new tables, identical pattern to every existing table
-- (db/migrations/0004_row_level_security.sql): USING restricts what a query
-- can read, WITH CHECK restricts what it can write, and FORCE makes the
-- policy apply even to the table's owner.
ALTER TABLE policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_documents FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON policy_documents
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE policy_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_passages FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON policy_passages
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));
