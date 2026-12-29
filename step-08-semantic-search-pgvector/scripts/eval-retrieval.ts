import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { ABSTAIN_THRESHOLD } from "../src/embeddings";

type Question = {
	company: string;
	orgId: string;
	question: string;
	expected: "abstain" | { documentId: string; line: number };
};

const EXPECTED_DIMENSIONS = 1024;

// Same seeded, no-network vector as src/embeddings.ts's testEmbed — kept
// separate here so this plain Node script never imports anything that
// touches the Ai global type, which only exists inside the Worker build.
function testEmbed(text: string): number[] {
	let seed = 0;
	for (let i = 0; i < text.length; i++) {
		seed = (Math.imul(seed, 31) + text.charCodeAt(i)) | 0;
	}
	let state = seed || 1;
	const vector: number[] = [];
	for (let i = 0; i < EXPECTED_DIMENSIONS; i++) {
		state = (Math.imul(state, 1103515245) + 12345) | 0;
		vector.push((state >>> 0) / 0xffffffff);
	}
	return vector;
}

async function realEmbed(accountId: string, apiToken: string, text: string): Promise<number[]> {
	const response = await fetch(
		`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/baai/bge-m3`,
		{
			method: "POST",
			headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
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
	if (!databaseUrl) throw new Error("DATABASE_URL is not set. Check your .dev.vars file.");

	const useTestEmbedder = process.env.EMBEDDER === "test";
	const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
	const apiToken = process.env.WORKERS_AI_API_TOKEN;
	if (!useTestEmbedder && (!accountId || !apiToken)) {
		throw new Error("CLOUDFLARE_ACCOUNT_ID and WORKERS_AI_API_TOKEN are required unless EMBEDDER=test.");
	}

	const questions: Question[] = JSON.parse(readFileSync("evals/retrieval.json", "utf-8"));
	const pool = new Pool({ connectionString: databaseUrl });

	// This script connects with one plain DATABASE_URL, not getPoolForOrg's
	// tenant router — so it can only reach shared-tier companies. A
	// dedicated-tier company's data lives in a different database reachable
	// only through a Cloudflare Hyperdrive binding, which doesn't exist
	// outside a running Worker. Refuse loudly rather than silently querying
	// the wrong database.
	for (const q of questions) {
		const tier = await pool.query<{ tier: string }>("SELECT tier FROM tenants WHERE org_id = $1", [q.orgId]);
		if (tier.rows[0]?.tier === "dedicated") {
			throw new Error(
				`"${q.orgId}" is a dedicated-tier company — this script can't reach its database. ` +
				`Remove it from retrieval.json, or extend this script with real tenant routing first.`,
			);
		}
	}

	let foundInTop3 = 0, totalWithExpectedPassage = 0;
	let correctAbstentions = 0, totalAbstainQuestions = 0;

	try {
		for (const q of questions) {
			const vector = useTestEmbedder ? testEmbed(q.question) : await realEmbed(accountId!, apiToken!, q.question);

			const client = await pool.connect();
			let rows;
			try {
				await client.query("BEGIN");
				await client.query("SELECT set_config('app.tenant_id', $1, true)", [q.orgId]);
				const result = await client.query(
					`SELECT document_id, line, embedding <=> $2::vector AS distance
						FROM policy_passages WHERE org_id = $1 ORDER BY distance ASC LIMIT 3`,
					[q.orgId, JSON.stringify(vector)],
				);
				rows = result.rows;
				await client.query("COMMIT");
			} finally {
				client.release();
			}

			const best = rows[0];
			const abstained = !best || Number(best.distance) > ABSTAIN_THRESHOLD;

			if (q.expected === "abstain") {
				totalAbstainQuestions++;
				if (abstained) correctAbstentions++;
				else console.log(`  [MISS abstain] "${q.question}" (${q.company}) — expected abstain, got ${rows[0]?.document_id}:${rows[0]?.line}`);
			} else {
				totalWithExpectedPassage++;
				const hit = !abstained && rows.some((r) => r.document_id === q.expected.documentId && Number(r.line) === q.expected.line);
				if (hit) foundInTop3++;
				else console.log(`  [MISS top-3] "${q.question}" (${q.company}) — expected ${q.expected.documentId}:${q.expected.line}, abstained=${abstained}`);
			}
		}
	} finally {
		await pool.end();
	}

	const foundRate = (foundInTop3 / totalWithExpectedPassage * 100).toFixed(1);
	const abstainRate = (correctAbstentions / totalAbstainQuestions * 100).toFixed(1);
	console.log(`\nFound-in-top-3: ${foundInTop3}/${totalWithExpectedPassage} (${foundRate}%)`);
	console.log(`Correct abstentions: ${correctAbstentions}/${totalAbstainQuestions} (${abstainRate}%)`);
}

main();