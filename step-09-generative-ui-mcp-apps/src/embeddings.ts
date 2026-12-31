const EXPECTED_DIMENSIONS = 1024;
/** Below this cosine distance, search_sales_policy and the retrieval eval both abstain. */
export const ABSTAIN_THRESHOLD = 0.4; // tuned against evals/retrieval.json: real matches top out at 0.3261, abstains start at 0.4420

/**
 * Splits a document into one passage per numbered rule (a line starting
 * "1.", "2.", …). Shared by the embed-policies script and the
 * add_policy_document tool, so a change to the splitting rule only
 * has to happen in one place.
 */
export function splitIntoPassages(text: string): { line: number; content: string }[] {
	return text
		.split("\n")
		.map((content, index) => ({ line: index + 1, content: content.trim() }))
		.filter((p) => /^\d+\./.test(p.content));
}

/**
 * A fake embedder with no network call: same text always produces the same
 * 1024-number vector. Used only when EMBEDDER === "test", so the test suite
 * never needs a real Workers AI connection.
 */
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

/**
 * Embeds one piece of text with bge-m3 (via the AI binding) and fails loudly
 * if the model ever returns a vector of the wrong length, instead of letting
 * a mismatched embedding reach the database (where vector(1024) would reject
 * it anyway, but with a far less specific error). Routes to the deterministic
 * test embedder instead when EMBEDDER === "test".
 */
export async function embed(env: { AI: Ai; EMBEDDER?: string }, text: string): Promise<number[]> {
	if (env.EMBEDDER === "test") {
		return testEmbed(text);
	}
	const result = await env.AI.run("@cf/baai/bge-m3", { text: [text] });
	// bge-m3's return type is a union; this narrows it before reading .data.

    if(!("data" in result)){
      throw new Error("Workers AI returned an async-queue response instead of an embedding; this server always expects a synchronous result.");
    }
    const vector = result.data?.[0];
    // Fail loudly here, not with a cryptic Postgres error two steps later.
    if(!vector || vector.length !== EXPECTED_DIMENSIONS){
      throw new Error(
        `Expected a ${EXPECTED_DIMENSIONS}-dimension embedding from @cf/baai/bge-m3, got ${vector?.length ?? "none"}.`,
      );
    }
	return vector;
}
