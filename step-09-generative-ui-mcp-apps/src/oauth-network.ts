import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";

/**
 * Hosts allowed to publish a Client ID Metadata Document that this sign-in
 * server will fetch and trust. An allowlist is stricter than Better Auth's
 * own https-only, no-redirect checks: it stops a legitimate AI app's address
 * from being used to reach anywhere else, known or not. ChatGPT's Client ID
 * Metadata Document lives at chatgpt.com. claude.ai, Claude Desktop, mobile
 * and Cowork share a Client ID Metadata Document hosted at claude.ai (our
 * server already advertises "client_id_metadata_document_supported": true
 * and "none" in token_endpoint_auth_methods_supported, which is what makes
 * Claude choose CIMD over Dynamic Client Registration, which this server
 * doesn't support). Without claude.ai in this allowlist, the fetch is
 * refused and Claude reports it as an invalid client.
 */
const ALLOWED_CIMD_HOSTS = new Set(["chatgpt.com", "claude.ai"]);

export function isMetadataDocumentUrlAllowed(clientIdUrl: string): boolean {
	try {
		return ALLOWED_CIMD_HOSTS.has(new URL(clientIdUrl).hostname);
	} catch {
		return false;
	}
}

/**
 * The fetcher cimd() uses for every Client ID Metadata Document and
 * discovery-owned resource (such as a client's jwks_uri). Better Auth's own
 * built-in fetcher is Node-only, so a Worker must supply one, and the lesson
 * behind this file is server-side request forgery (SSRF): a stranger could
 * hand the sign-in server an address inside its own private network and
 * have it fetched with the sign-in server's own access. Three rules follow:
 * https only, never follow a redirect (the redirected-to address could be
 * private), and a size/time limit so one slow or huge response can't tie up
 * the Worker. Resolving the hostname to one pinned address and connecting to
 * that same address — the strongest SSRF defense — is not something a
 * Worker's own fetch() can do; the isMetadataDocumentUrlAllowed allowlist
 * above is what actually bounds the blast radius here.
 */
export const fetchClientMetadataResource: ClientMetadataResourceFetch = async (input, init) => {
	const url = typeof input === "string" ? new URL(input) : input instanceof URL ? input : new URL(input.url);

	console.log("url.protocol =", url.protocol);
	if (url.protocol !== "https:") {
		throw new Error(`Refusing to fetch a Client ID Metadata Document over ${url.protocol}`);
	}

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 5000);
	try {
		const response = await fetch(url, {
			...init,
			redirect: "manual",
			signal: controller.signal,
		});

		// Under redirect: "manual", a Worker's fetch() hands back the 3xx
		// response itself (not an opaque one, as a browser's fetch would) — so
		// every redirect status is refused here. 304 Not Modified (cimd()'s
		// revalidation with If-None-Match) is not a redirect and passes through.
		if (response.status >= 300 && response.status < 400 && response.status !== 304) {
			throw new Error(`Metadata document fetch returned HTTP ${response.status}, a redirect, which is refused`);
		}

		const contentLength = response.headers.get("content-length");
		if (contentLength && Number(contentLength) > 5 * 1024) {
			throw new Error("Metadata document is larger than the 5 KB limit");
		}

		return response;
	} finally {
		clearTimeout(timeout);
	}
};
