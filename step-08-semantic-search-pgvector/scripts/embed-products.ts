import { Pool } from "pg";

const EXPECTED_DIMENSIONS = 1024;

async function embed(accountId: string, apiToken: string, text: string): Promise<number[]> {
	const response = await fetch(
		`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/baai/bge-m3`,
		{
			method: "POST",
			headers: {
				Authorization: `Bearer ${apiToken}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ text: [text] }),
		},
	);
	const json: any = await response.json();
	if (!json.success) {
		throw new Error(`Workers AI error: ${JSON.stringify(json.errors)}`);
	}
	const vector = json.result?.data?.[0];
	if (!vector || vector.length !== EXPECTED_DIMENSIONS) {
		throw new Error(`Expected a ${EXPECTED_DIMENSIONS}-dimension embedding, got ${vector?.length ?? "none"}.`);
	}
	return vector;
}

async function main() {
	const databaseUrl = process.env.DATABASE_URL;
	const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
	const apiToken = process.env.WORKERS_AI_API_TOKEN;
	if (!databaseUrl) throw new Error("DATABASE_URL is not set. Check your .dev.vars file.");
	if (!accountId) throw new Error("CLOUDFLARE_ACCOUNT_ID is not set. Check your .dev.vars file.");
	if (!apiToken) throw new Error("WORKERS_AI_API_TOKEN is not set. Check your .dev.vars file.");

	const pool = new Pool({ connectionString: databaseUrl });

	// Every product with a description but no embedding yet — re-running this
	// script is safe, it only fills in what's missing.
	const { rows } = await pool.query<{ org_id: string; product_id: string; name: string; description: string }>(
		`SELECT org_id, product_id, name, description FROM products
			WHERE description IS NOT NULL AND description_embedding IS NULL`,
	);

	for (const product of rows) {
		const vector = await embed(accountId, apiToken, product.description);
		await pool.query(
			`UPDATE products SET description_embedding = $3 WHERE org_id = $1 AND product_id = $2`,
			[product.org_id, product.product_id, JSON.stringify(vector)],
		);
		console.log(`Embedded ${product.org_id}/${product.name}.`);
	}

	console.log(`\nEmbedded ${rows.length} product(s).`);

	await pool.end();
}

main();
