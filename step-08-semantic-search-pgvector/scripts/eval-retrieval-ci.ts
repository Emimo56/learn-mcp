import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { splitIntoPassages, ABSTAIN_THRESHOLD } from "../src/embeddings";

type Question = {
	company: string;
	orgId: string;
	question: string;
	expected: "abstain" | { documentId: string; line: number };
};

const EXPECTED_DIMENSIONS = 1024;
const DOCUMENT_ID = "sales-policy";
const POLICY_FILES: Record<string, string> = {
	"org-acme-matrix": "policies/acme.md",
	"org-beta-matrix": "policies/beta.md",
};

// Same deterministic, no-network vector as src/embeddings.ts's testEmbed —
// duplicated here so this standalone script never imports the Ai global type.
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

async function main() {
	const databaseUrl = process.env.DATABASE_URL;
	if (!databaseUrl) throw new Error("DATABASE_URL is not set.");

	const questions: Question[] = JSON.parse(readFileSync("evals/retrieval.json", "utf-8"));
	const generateBaseline = process.argv.includes("--write-baseline");

	const pool = new Pool({ connectionString: databaseUrl });
	const client = await pool.connect();

	let foundInTop3 = 0, totalWithExpectedPassage = 0;
	let correctAbstentions = 0, totalAbstainQuestions = 0;

	try {
		await client.query("BEGIN");

		// Replace the real passages with deterministic test vectors, for both
		// companies — all inside this one transaction. We ROLLBACK at the end
		// no matter what, so the real bge-m3 embeddings are never actually
		// changed, and this run never needs network access or a Cloudflare login.
		for (const [orgId, file] of Object.entries(POLICY_FILES)) {
			const text = readFileSync(file, "utf-8");
			const passages = splitIntoPassages(text);
			await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
			await client.query("DELETE FROM policy_passages WHERE org_id = $1 AND document_id = $2", [orgId, DOCUMENT_ID]);
			for (const p of passages) {
				const vector = testEmbed(p.content);
				await client.query(
					`INSERT INTO policy_passages (org_id, document_id, line, content, embedding)
						VALUES ($1, $2, $3, $4, $5)`,
					[orgId, DOCUMENT_ID, p.line, p.content, JSON.stringify(vector)],
				);
			}
		}

		for (const q of questions) {
			const vector = testEmbed(q.question);
			await client.query("SELECT set_config('app.tenant_id', $1, true)", [q.orgId]);
			const { rows } = await client.query(
				`SELECT document_id, line, embedding <=> $2::vector AS distance
					FROM policy_passages WHERE org_id = $1 ORDER BY distance ASC LIMIT 3`,
				[q.orgId, JSON.stringify(vector)],
			);

			const best = rows[0];
			const abstained = !best || Number(best.distance) > ABSTAIN_THRESHOLD;

			if (q.expected === "abstain") {
				totalAbstainQuestions++;
				if (abstained) correctAbstentions++;
			} else {
				totalWithExpectedPassage++;
				const hit = !abstained && rows.some((r) => r.document_id === q.expected.documentId && Number(r.line) === q.expected.line);
				if (hit) foundInTop3++;
			}
		}
	} finally {
		await client.query("ROLLBACK").catch(() => {});
		client.release();
		await pool.end();
	}

	console.log(`Found-in-top-3: ${foundInTop3}/${totalWithExpectedPassage}`);
	console.log(`Correct abstentions: ${correctAbstentions}/${totalAbstainQuestions}`);

	if (generateBaseline) {
		const fs = await import("node:fs");
		fs.writeFileSync(
			"evals/retrieval-ci-baseline.json",
			JSON.stringify({ foundInTop3, totalWithExpectedPassage, correctAbstentions, totalAbstainQuestions }, null, "\t") + "\n",
		);
		console.log("Wrote evals/retrieval-ci-baseline.json");
		return;
	}

	const baseline = JSON.parse(readFileSync("evals/retrieval-ci-baseline.json", "utf-8"));
	if (foundInTop3 < baseline.foundInTop3) {
		console.error(`FAIL: found-in-top-3 dropped (was ${baseline.foundInTop3}, now ${foundInTop3})`);
		process.exit(1);
	}
	if (correctAbstentions < baseline.correctAbstentions) {
		console.error(`FAIL: correct-abstentions dropped (was ${baseline.correctAbstentions}, now ${correctAbstentions})`);
		process.exit(1);
	}
	console.log("OK: retrieval did not get worse than the baseline.");
}

main();