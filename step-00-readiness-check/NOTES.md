# Step 00: Readiness Check — Notes

Done when I have passed  all 7 checks and documented them here. 
## Tool versions

| Tool | Version | Required | OK? |
| --- | --- | --- | --- |
| Node.js | v24.19.0 | ≥ 24 | ✅ |
| npm | 11.4.2 | — | ✅ |
| git | 2.46.0 | — | ✅ |
| wrangler (npx) | 4.171.0 | — | ✅ (installed on first use, as expected) |

## The seven checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Yes | Forked `panaversity/learn-mcp` to my own GitHub account and cloned it locally. `git remote -v` confirms `origin` points to my fork (`Emimo56/learn-mcp`) and `upstream` points to the original bootcamp repo. |
| 2. The terminal | Yes | Ran the four version checks above from a terminal in the repo folder. Set `$env:STOCKROOM_ENV = "dev"` in PowerShell, confirmed `echo $env:STOCKROOM_ENV` printed `dev`, then opened a new terminal window and confirmed it printed nothing — environment variables don't persist across terminal sessions. |
| 3. Reading TypeScript | Yes, on first try | Read the `checkStock` example and correctly identified that `{ sku: "A-1", quantity: 2.5 }` fails validation because `quantity` isn't a whole number, so it returns `{ ok: false, message: "sku and a positive whole quantity are required" }` before any request is sent. |
| 4. HTTP, JSON and APIs | Yes, on first try | Correctly identified `200` for an existing repo and `404 Not Found` for a repo that doesn't exist. |
| 5. SQL basics | Yes, on first try | Correctly worked out that the query returns one row, `Karachi Foods, 500` — the `WHERE o.total > 100` filter drops order 12 (total 50) before grouping, which removes Lahore Traders entirely. |
| 6. Keeping secrets safe | Yes, on second try | First answer ("delete the secret") was incomplete. Learned: locally, secrets go in `.dev.vars` (git-ignored); in production they're set with `wrangler secret put`; and if a real key is pushed to a public fork, the first step is to **rotate it** (new key, revoke the old one) — deleting the commit alone isn't enough, since the key may already have been scraped from public history. |
| 7. Working with Claude in a Claude project | Yes | No separate Claude project available yet, so used the Code tab fallback: local `learn-mcp` folder open, `CLAUDE.md` updated with "Work in my local clone of learn-mcp. Read AGENTS.md first. Never commit or push: I review, commit and push in GitHub Desktop." Confirmed the session's permission mode is `default` (every command needs explicit approval — not auto-accept/bypass). Tested the `build-mcp-server` skill with "which deployment model fits a server that Claude and ChatGPT reach over the internet?" — it answered "a remote server over Streamable HTTP" without editing any files. Asked which permissions/folders/accounts Claude can use in this thread; the answer (scoped to this folder only, default permission mode, no connected Cloudflare/GitHub/Neon accounts) matched expectations. |

## Gaps closed

- Check 6 (secrets): re-read the explanation of rotating vs. deleting a leaked key before passing.

## Reflection: what I'd do differently next time

- I assumed "delete the leaked secret" was enough on check 6 — I hadn't connected that a public fork's git history can be scraped before you even notice the leak. Next time I'll read the secrets-handling lesson (and the field guide section on keys) before answering, not after.
- I didn't realize a written "never commit or push" instruction in `CLAUDE.md` isn't itself a permission boundary — the permission mode (and my own Allow/Deny clicks) is what actually enforces it. Worth checking the session's permission mode explicitly at the start of every step, not just step 00.
- No separate Claude "project" was available in this app, so I used the Code tab fallback (local folder + `CLAUDE.md`) instead. Good to confirm this still satisfies check 7's intent rather than assuming it's a blocker.

Ready for Step 01.
