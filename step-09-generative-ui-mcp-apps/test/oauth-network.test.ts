import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchClientMetadataResource } from "../src/oauth-network";

/**
 * Prompt 8's security review added redirect refusal and a size/time limit to
 * the Client ID Metadata Document fetcher (the one place this server fetches
 * an address a stranger controls). These tests are the "add a test for each
 * case" half of that prompt: every redirect status the fetch() spec defines
 * (301, 302, 303, 307, 308) must be refused, and 304 Not Modified — not a
 * redirect, just cimd()'s own cache revalidation — must pass through.
 */
describe("fetchClientMetadataResource", () => {
	const originalFetch = globalThis.fetch;

	beforeEach(() => {
		globalThis.fetch = vi.fn();
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	const redirectStatuses = [301, 302, 303, 307, 308];

	for (const status of redirectStatuses) {
		it(`refuses a ${status} redirect`, async () => {
			(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
				new Response(null, { status }),
			);

			await expect(
				fetchClientMetadataResource("https://chatgpt.com/oauth/client.json"),
			).rejects.toThrow(/redirect/i);
		});
	}

	it("passes a 304 Not Modified through instead of refusing it", async () => {
		const notModified = new Response(null, { status: 304 });
		(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(notModified);

		const response = await fetchClientMetadataResource(
			"https://chatgpt.com/oauth/client.json",
		);

		expect(response.status).toBe(304);
	});

	it("refuses a non-https URL before ever calling fetch", async () => {
		await expect(
			fetchClientMetadataResource("http://chatgpt.com/oauth/client.json"),
		).rejects.toThrow(/refusing to fetch/i);

		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it("passes redirect: manual to fetch, so a redirect response is readable instead of opaque", async () => {
		(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
			new Response(null, { status: 200 }),
		);

		await fetchClientMetadataResource("https://chatgpt.com/oauth/client.json");

		expect(globalThis.fetch).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ redirect: "manual" }),
		);
	});
});
