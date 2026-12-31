import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource, isMetadataDocumentUrlAllowed } from "./oauth-network";

/**
 * Used only by the Better Auth CLI (`npx auth generate`), to emit the SQL for
 * the tables src/auth.ts's plugins need. The CLI can't read a D1 binding —
 * "Only kysely adapter is supported for migrations" — so this instance runs
 * on an empty in-memory SQLite database instead. Its `resource` is a
 * placeholder: the CLI only introspects the schema these plugins declare,
 * it never issues a real token.
 */
export const auth = betterAuth({
	database: new DatabaseSync(":memory:"),
	secret: "cli-schema-generation-only-cli-schema-generation-only",
	baseURL: "https://cli.invalid",
	emailAndPassword: {
		enabled: true,
	},
	plugins: [
		jwt(),
		organization(),
		mcp({
			resource: "https://cli.invalid/mcp",
			loginPage: "/sign-in",
			consentPage: "/consent",
			refreshTokenReuseInterval: 0,
			postLogin: {
				page: "/consent",
				shouldRedirect: async () => false,
				consentReferenceId: async () => undefined,
			},
			customAccessTokenClaims: async () => ({}),
		}),
		cimd({
			fetchClientMetadataResource,
			metadataProfile: "mcp-2026-07-28",
			isMetadataDocumentUrlAllowed: (clientIdUrl) => isMetadataDocumentUrlAllowed(clientIdUrl),
		}),
	],
});
