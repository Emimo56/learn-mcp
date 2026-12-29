import { Pool } from "pg";

// Copies one company's full data (categories, products with their sku and
// embedding, policy documents and passages) into another company — used to
// set up a real signed-in test company for live Claude/ChatGPT testing,
// without re-embedding anything (embeddings are copied as-is).
const sourceOrgId = process.argv[2];
const targetOrgId = process.argv[3];
if (!sourceOrgId || !targetOrgId) {
	throw new Error("Usage: npm run seed:test-company -- <source_org_id> <target_org_id>");
}

async function main() {
	const databaseUrl = process.env.DATABASE_URL;
	if (!databaseUrl) throw new Error("DATABASE_URL is not set. Check your .dev.vars file.");

	const pool = new Pool({ connectionString: databaseUrl });

	// Without this row, getPoolForOrg has nothing to route on — the server
	// can't find a database for an org_id the tenants table has never heard of.
	await pool.query(
		`INSERT INTO tenants (org_id, tier, database_binding_name) VALUES ($1, 'shared', 'HYPERDRIVE')
		 ON CONFLICT (org_id) DO NOTHING`,
		[targetOrgId],
	);

	await pool.query(
		`INSERT INTO categories (org_id, name)
		 SELECT $1, name FROM categories WHERE org_id = $2
		 ON CONFLICT (org_id, name) DO NOTHING`,
		[targetOrgId, sourceOrgId],
	);

	await pool.query(
		`INSERT INTO products (org_id, name, category_id, price, description, description_embedding, sku)
		 SELECT $1, sp.name, tc.category_id, sp.price, sp.description, sp.description_embedding, sp.sku
		 FROM products sp
		 JOIN categories sc ON sc.org_id = $2 AND sc.category_id = sp.category_id
		 JOIN categories tc ON tc.org_id = $1 AND tc.name = sc.name
		 WHERE sp.org_id = $2`,
		[targetOrgId, sourceOrgId],
	);

	await pool.query(
		`INSERT INTO policy_documents (org_id, document_id, version, title)
		 SELECT $1, document_id, version, title FROM policy_documents WHERE org_id = $2
		 ON CONFLICT (org_id, document_id) DO UPDATE SET version = excluded.version, title = excluded.title`,
		[targetOrgId, sourceOrgId],
	);

	await pool.query(`DELETE FROM policy_passages WHERE org_id = $1`, [targetOrgId]);
	await pool.query(
		`INSERT INTO policy_passages (org_id, document_id, line, content, embedding)
		 SELECT $1, document_id, line, content, embedding FROM policy_passages WHERE org_id = $2`,
		[targetOrgId, sourceOrgId],
	);

	console.log(`Copied ${sourceOrgId}'s categories, products and policies into ${targetOrgId}.`);

	await pool.end();
}

main();
