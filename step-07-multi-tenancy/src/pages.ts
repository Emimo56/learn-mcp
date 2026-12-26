/**
 * Plain HTML + vanilla JavaScript pages for Better Auth's `loginPage` and
 * `consentPage` (`mcp()`'s options in src/auth.ts). No React yet — that
 * starts in step 9. Both pages talk to Better Auth only through its own
 * `/api/auth/*` HTTP endpoints, using the browser's own session cookie
 * (`credentials: "include"`) — never a token the page itself holds.
 */

function page(title: string, body: string): Response {
	const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
	body { font-family: system-ui, sans-serif; max-width: 28rem; margin: 4rem auto; padding: 0 1rem; color: #1a1a1a; }
	h1 { font-size: 1.25rem; }
	label { display: block; margin: 1rem 0 0.25rem; font-size: 0.9rem; }
	input { width: 100%; padding: 0.5rem; font-size: 1rem; box-sizing: border-box; }
	button { margin-top: 1rem; padding: 0.5rem 1rem; font-size: 1rem; cursor: pointer; }
	.error { color: #b00020; margin-top: 1rem; }
	.org-list button, .scope-consent button { display: block; width: 100%; margin: 0.5rem 0; text-align: left; }
</style>
</head>
<body>
${body}
</body>
</html>`;
	return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}

/**
 * Replicates `@better-auth/oauth-provider`'s client-side `buildSignedOAuthQuery`:
 * the server signs the query string it redirects here with (`sig` plus a
 * `ba_param` list naming every signed field), and that signed subset must be
 * sent back verbatim as `oauth_query` when this page later calls
 * `/api/auth/oauth2/consent` or `/api/auth/oauth2/continue`. This page never
 * creates or checks that signature itself — only Better Auth's own secret
 * can do that — it only forwards the exact bytes the server already signed.
 */
const SIGNED_QUERY_HELPER = `
function signedOAuthQuery() {
	const params = new URLSearchParams(window.location.search);
	if (!params.has("sig")) return undefined;
	const signedNames = params.getAll("ba_param");
	if (!signedNames.length) return undefined;
	const allowed = new Set([...signedNames, "ba_param"]);
	const out = new URLSearchParams();
	for (const [key, value] of params.entries()) {
		if (key === "sig" || allowed.has(key)) out.append(key, value);
	}
	return out.toString();
}
`;

export function signInPage(): Response {
	return page(
		"Sign in — Stockroom notes",
		`<h1>Sign in to Stockroom notes</h1>
<p id="error" class="error" hidden></p>
<form id="form">
	<label for="email">Email</label>
	<input id="email" name="email" type="email" required autocomplete="email">
	<label for="password">Password</label>
	<input id="password" name="password" type="password" required minlength="8" autocomplete="current-password">
	<button type="submit" id="submit">Sign in</button>
</form>
<p><button type="button" id="toggle">Need an account? Create one instead</button></p>
<script>
	const form = document.getElementById("form");
	const error = document.getElementById("error");
	const toggle = document.getElementById("toggle");
	const submit = document.getElementById("submit");
	let mode = "sign-in";
	toggle.addEventListener("click", () => {
		mode = mode === "sign-in" ? "sign-up" : "sign-in";
		toggle.textContent = mode === "sign-in" ? "Need an account? Create one instead" : "Already have an account? Sign in instead";
		submit.textContent = mode === "sign-in" ? "Sign in" : "Create account";
	});
	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		error.hidden = true;
		const email = document.getElementById("email").value;
		const password = document.getElementById("password").value;
		const endpoint = mode === "sign-in" ? "/api/auth/sign-in/email" : "/api/auth/sign-up/email";
		const body = mode === "sign-in" ? { email, password } : { email, password, name: email };
		const response = await fetch(endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			credentials: "include",
			body: JSON.stringify(body),
		});
		if (!response.ok) {
			const problem = await response.json().catch(() => null);
			error.textContent = problem && problem.message ? problem.message : "Sign-in failed. Check your email and password.";
			error.hidden = false;
			return;
		}
		// Signed in (or signed up): resume the OAuth request this page was
		// opened for, with the same signed query string it arrived with.
		window.location.href = "/api/auth/oauth2/authorize" + window.location.search;
	});
</script>`,
	);
}

export function consentPage(): Response {
	return page(
		"Allow access — Stockroom notes",
		`<div id="org-picker" hidden>
	<h1>Which company is this for?</h1>
	<p>Pick the company whose notes this app should see.</p>
	<div class="org-list" id="org-list"></div>
</div>
<div id="scope-consent" hidden>
	<h1>Allow access?</h1>
	<p id="scope-description"></p>
	<div class="scope-consent">
		<button type="button" id="allow">Allow</button>
		<button type="button" id="deny">Deny</button>
	</div>
</div>
<p id="error" class="error" hidden></p>
<script>
${SIGNED_QUERY_HELPER}
	const error = document.getElementById("error");
	function showError(message) {
		error.textContent = message;
		error.hidden = false;
	}

	async function continuePostLogin(organizationId) {
		await fetch("/api/auth/organization/set-active", {
			method: "POST",
			headers: { "content-type": "application/json" },
			credentials: "include",
			body: JSON.stringify({ organizationId }),
		});
		const response = await fetch("/api/auth/oauth2/continue", {
			method: "POST",
			headers: { "content-type": "application/json" },
			credentials: "include",
			body: JSON.stringify({ postLogin: true, oauth_query: signedOAuthQuery() }),
		});
		const result = await response.json();
		if (result.url) window.location.href = result.url;
		else showError("Could not continue sign-in. Try again from the start.");
	}

	async function respondToConsent(accept) {
		const response = await fetch("/api/auth/oauth2/consent", {
			method: "POST",
			headers: { "content-type": "application/json" },
			credentials: "include",
			body: JSON.stringify({ accept, oauth_query: signedOAuthQuery() }),
		});
		const result = await response.json();
		if (result.url) window.location.href = result.url;
		else showError("Could not complete sign-in. Try again from the start.");
	}

	async function init() {
		const params = new URLSearchParams(window.location.search);
		// Both screens share /consent. Better Auth adds "ba_pl" only once the
		// company step is done; there is no "code" until after the user clicks Allow.
		if (params.has("ba_pl")) {
			const scope = params.get("scope") || "";
			const clientId = params.get("client_id") || "this app";
			document.getElementById("scope-description").textContent =
				clientId + " is asking to access: " + scope;
			document.getElementById("scope-consent").hidden = false;
			document.getElementById("allow").addEventListener("click", () => respondToConsent(true));
			document.getElementById("deny").addEventListener("click", () => respondToConsent(false));
			return;
		}

		const response = await fetch("/api/auth/organization/list", { credentials: "include" });
		const organizations = await response.json();
		const list = document.getElementById("org-list");
		if (!Array.isArray(organizations) || organizations.length === 0) {
			showError("No company found for this account. Sign in again.");
			return;
		}
		for (const organization of organizations) {
			const button = document.createElement("button");
			button.type = "button";
			button.textContent = organization.name;
			button.addEventListener("click", () => continuePostLogin(organization.id));
			list.appendChild(button);
		}
		document.getElementById("org-picker").hidden = false;
	}

	init();
</script>`,
	);
}

export function acceptInvitationPage(invitationId: string): Response {
	return page(
		"Accept invitation — Stockroom notes",
		`<h1>Accept invitation</h1>
<p id="status">Checking your sign-in...</p>
<div id="signin" hidden>
	<p>Sign in with the exact email this invitation was sent to — accepting only works for a matching, verified address.</p>
	<form id="form">
		<label for="email">Email</label>
		<input id="email" name="email" type="email" required autocomplete="email">
		<label for="password">Password</label>
		<input id="password" name="password" type="password" required minlength="8" autocomplete="current-password">
		<button type="submit" id="submit">Sign in</button>
	</form>
	<p><button type="button" id="toggle">Need an account? Create one instead</button></p>
</div>
<p id="error" class="error" hidden></p>
<script>
	const invitationId = ${JSON.stringify(invitationId)};
	const statusEl = document.getElementById("status");
	const signinEl = document.getElementById("signin");
	const errorEl = document.getElementById("error");
	function showError(message) {
		errorEl.textContent = message;
		errorEl.hidden = false;
	}

	async function acceptNow() {
		const response = await fetch("/invitations/" + invitationId + "/accept", {
			method: "POST",
			credentials: "include",
		});
		const result = await response.json().catch(() => null);
		if (response.ok) {
			signinEl.hidden = true;
			statusEl.hidden = false;
			statusEl.textContent = "You're in! You've joined " + (result && result.organizationName ? result.organizationName : "the company") + " as " + (result && result.role ? result.role : "a member") + ".";
		} else {
			statusEl.hidden = true;
			showError(result && result.message ? result.message : "Could not accept this invitation.");
		}
	}

	async function init() {
		const response = await fetch("/api/auth/get-session", { credentials: "include" });
		const session = await response.json().catch(() => null);
		if (!session || !session.user) {
			statusEl.textContent = "Sign in to accept this invitation.";
			signinEl.hidden = false;
			return;
		}
		statusEl.textContent = "Signed in as " + session.user.email + ". Accepting...";
		await acceptNow();
	}

	let mode = "sign-in";
	const toggle = document.getElementById("toggle");
	const submit = document.getElementById("submit");
	toggle.addEventListener("click", () => {
		mode = mode === "sign-in" ? "sign-up" : "sign-in";
		toggle.textContent = mode === "sign-in" ? "Need an account? Create one instead" : "Already have an account? Sign in instead";
		submit.textContent = mode === "sign-in" ? "Sign in" : "Create account";
	});
	document.getElementById("form").addEventListener("submit", async (event) => {
		event.preventDefault();
		errorEl.hidden = true;
		const email = document.getElementById("email").value;
		const password = document.getElementById("password").value;
		const endpoint = mode === "sign-in" ? "/api/auth/sign-in/email" : "/api/auth/sign-up/email";
		const body = mode === "sign-in" ? { email, password } : { email, password, name: email };
		const response = await fetch(endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			credentials: "include",
			body: JSON.stringify(body),
		});
		if (!response.ok) {
			const problem = await response.json().catch(() => null);
			showError(problem && problem.message ? problem.message : "Sign-in failed. Check your email and password.");
			return;
		}
		signinEl.hidden = true;
		statusEl.hidden = false;
		statusEl.textContent = "Signed in. Accepting...";
		await acceptNow();
	});

	init();
</script>`,
	);
}
