import { describe, expect, it } from "vitest";
import { isMetadataDocumentUrlAllowed } from "../src/oauth-network";

// Scratch learning test: checks my predictions about the CIMD host allowlist.
describe("isMetadataDocumentUrlAllowed", () => {
	it("allows the exact host chatgpt.com", () => {
		expect(isMetadataDocumentUrlAllowed("https://chatgpt.com/oauth/client.json")).toBe(true);
	});

	it("refuses a different host, even a subdomain", () => {
		expect(isMetadataDocumentUrlAllowed("https://www.chatgpt.com/x")).toBe(false);
	});

	it("refuses text that is not a URL (catch returns false)", () => {
		expect(isMetadataDocumentUrlAllowed("hello")).toBe(false);
	});

	it("refuses the trick: chatgpt.com only appears in the path", () => {
		expect(isMetadataDocumentUrlAllowed("https://evil.com/chatgpt.com")).toBe(false);
	});

	it("allows capital letters, because URL().hostname lowercases", () => {
		expect(isMetadataDocumentUrlAllowed("https://CHATGPT.COM/x")).toBe(true);
	});
});
