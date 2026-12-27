import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource, isMetadataDocumentUrlAllowed } from "./oauth-network";

interface AuthEnv {
	AUTH_DB: D1Database;
	BETTER_AUTH_SECRET: string;
}

/**
 * Builds a fresh Better Auth instance for one request. Built fresh every
 * time, never cached at module level: on Workers, a cached instance made
 * every later request hang (the book's field guide, F3). `request` supplies
 * the connector's own address, so the sign-in server's resource and base
 * URL always match whatever address this Worker is actually serving —
 * localhost in dev, the deployed Worker's own domain in production — with
 * nothing hardcoded.
 */
export function createAuth(env: AuthEnv, request: Request) {
	const resource = new URL("/mcp", request.url).toString();

	// Prompt 8's security review, CORS: no `trustedOrigins` is set, and no
	// Access-Control-* headers are sent anywhere in this Worker. CORS only
	// matters when a browser tab on one origin reads a response from another
	// (lesson 18.x). Every caller here is server-to-server (Claude Desktop,
	// ChatGPT's backend) or same-origin (our own /sign-in, /consent pages
	// share this Worker's domain with /mcp), so there is nothing to fix. This
	// will need a second look once step 9's widgets run inside an iframe,
	// which is a real browser context.
	const auth = betterAuth({
		database: env.AUTH_DB,
		secret: env.BETTER_AUTH_SECRET,
		baseURL: new URL(request.url).origin,
		basePath: "/api/auth",

		// The only sign-in method this step supports (step 4's "Learn first"
		// decision): email + password, checked against a stored hash. No
		// password is ever seen by the AI app or the connector (lesson 18.2).
		emailAndPassword: {
			enabled: true,
		},

		databaseHooks: {
			user: {
				create: {
					// This step has no mail provider, so Better Auth can never send a
					// verification email — emailVerified would stay false forever,
					// silently blocking acceptInvitation's required check (index.ts).
					// Signing up with the exact invited email IS the verification in
					// this step's auth model (see the comment above acceptInvitation),
					// so mark every new account verified at creation.
					before: async (user) => {
						return { data: { ...user, emailVerified: true } };
					},
					// A first sign-in creates a personal company (the README's own
					// words), so there is always at least one company to pick on the
					// consent screen. Called with an explicit userId, this runs as the
					// server itself, not as a signed-in session.
					after: async (user) => {
						// No `headers` (and no `request`) in this call: Better Auth's own
						// check is "no session AND (headers or request present) => reject",
						// so passing headers at all — even an empty Headers() — is read as
						// an unauthenticated request and throws. Omitting it entirely is
						// what tells Better Auth this is the server itself acting, trusted
						// only because `userId` is explicit and this hook is trusted code.
						await auth.api.createOrganization({
							body: {
								name: `${user.name || user.email}'s company`,
								slug: `org-${user.id}`,
								userId: user.id,
							},
						});
					},
				},
			},
		},

		plugins: [
			// Makes the signing key, signs every sign-in token, and publishes the
			// matching public keys at /api/auth/jwks, so the connector can check a
			// token's signature itself (lesson 18.6) without calling this server.
			jwt(),

			// Companies, memberships and roles (owner, admin, member). The creator
			// of a company becomes its owner; later members are added as admin or
			// member, which is what the admin-only list_company_members tool checks.
			organization(),

			// Turns this Worker into the MCP sign-in server for one connector
			// address (`resource`, bound to the token's audience — lesson 18.6).
			mcp({
				resource,
				//loginPage / consentPage — tells Better Auth which URLs show your own sign-in
				//  and "Allow Claude" pages (the ones routed in index.ts:261-262).
				loginPage: "/sign-in",
				consentPage: "/consent",
				// MCP overrides OAuth Provider's default reuse window; the README's
				// own choice is to disable it, so a replayed refresh is always refused.
				//refreshTokenReuseInterval: 0 — a refresh token can never be reused once spent; 
				// every refresh must be fresh (anti-replay)
				refreshTokenReuseInterval: 0,
				//postLogin.shouldRedirect — after login, send the
				//  user to /consent only if they haven't picked a company yet (activeOrganizationId missing)
				postLogin: {
					// After sign-in, show the company picker only if no company has
					// been chosen yet for this session.
					page: "/consent",
					shouldRedirect: async ({ session }) => !(session as { activeOrganizationId?: string }).activeOrganizationId,
					// Ties this consent to the company the picker set as active. The
					// membership is re-checked against this value on every later call
					// (lesson 18.10), never trusted from an old token.
					// consentReferenceId — ties the consent decision to
					//  which company was picked — this becomes the thing checked later for trustless mode
					consentReferenceId: async ({ session }) =>
						(session as { activeOrganizationId?: string }).activeOrganizationId ?? undefined,
				},
				// Writes the chosen company into every sign-in token as `tenant` —
				// the one place a token's company claim is set, and the only place
				// the connector will ever read it from (never a tool argument).
				// customAccessTokenClaims — writes that chosen company onto the token as tenant. 
				// This is the one and only place a token's company claim is ever set.
				customAccessTokenClaims: async ({ referenceId }) => ({ tenant: referenceId }),
			}),

			// Accepts Client ID Metadata Documents (lesson 18.3/18.5): an AI app
			// identifies itself with an HTTPS URL instead of registering a client
			// by hand. Dynamic Client Registration is left off entirely, so CIMD
			// is the only client-discovery path this step builds.
			cimd({
				fetchClientMetadataResource,
				metadataProfile: "mcp-2026-07-28",
				isMetadataDocumentUrlAllowed: (clientIdUrl) => isMetadataDocumentUrlAllowed(clientIdUrl),
			}),
		],
	});

	return auth;
}

export type Auth = ReturnType<typeof createAuth>;
