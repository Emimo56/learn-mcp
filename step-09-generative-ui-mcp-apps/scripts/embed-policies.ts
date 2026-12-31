import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { splitIntoPassages } from "../src/embeddings";

const EXPECTED_DIMENSIONS = 1024;

const DOCUMENTS = [
	{ orgId: "org-acme-matrix", documentId: "sales-policy", title: "Acme Distributors sales policy", file: "policies/acme.md" },
	{ orgId: "org-beta-matrix", documentId: "sales-policy", title: "Beta Supply Co. sales policy", file: "policies/beta.md" },
];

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

	for (const doc of DOCUMENTS) {
		const text = readFileSync(doc.file, "utf-8");
		const passages = splitIntoPassages(text);

		await pool.query(
			`INSERT INTO policy_documents (org_id, document_id, version, title)
			 VALUES ($1, $2, 1, $3)
			 ON CONFLICT (org_id, document_id)
			 DO UPDATE SET version = policy_documents.version + 1, title = excluded.title`,
			[doc.orgId, doc.documentId, doc.title],
		);

		// Replace this document's passages entirely, since line numbers and
		// content may have shifted since the last run.
		await pool.query(`DELETE FROM policy_passages WHERE org_id = $1 AND document_id = $2`, [
			doc.orgId,
			doc.documentId,
		]);

		for (const passage of passages) {
			const vector = await embed(accountId, apiToken, passage.content);
			await pool.query(
				`INSERT INTO policy_passages (org_id, document_id, line, content, embedding)
				 VALUES ($1, $2, $3, $4, $5)`,
				[doc.orgId, doc.documentId, passage.line, passage.content, JSON.stringify(vector)],
			);
		}

		console.log(`Embedded ${passages.length} passages for ${doc.orgId}/${doc.documentId}.`);
	}

	await pool.end();
}

main();