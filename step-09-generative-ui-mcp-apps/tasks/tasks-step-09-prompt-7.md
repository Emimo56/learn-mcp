# Prompt 7 — Test portability: deploy, then test across clients

Goal: deploy `learn-mcp-step-09` for real, add it as a custom connector to
Claude (web + Desktop) and ChatGPT, and actually watch the three widgets render
and behave — the thing the flaky free tunnel couldn't reliably give us. Then
write down what, if anything, behaves differently between clients.

## Task 1 — Confirm deploy readiness (no deploy yet)

Before `cf deploy`, a few things need to already be true:
- `BETTER_AUTH_SECRET` must exist as a **real deployed secret** on
  `learn-mcp-step-09` (not just in your local `.dev.vars`) — `cloudflare.config.ts`
  declares it as `bindings.secret()`, so the deployed Worker needs its own copy.
- Your D1, KV, and Hyperdrive bindings for step-09 must already exist on
  Cloudflare (they should, from prompt 1's "Copying a step" setup) — this task is
  just confirming, not creating anything new.

Check whether the secret is already set. If you're not sure, the safe move is to
set it again — Better Auth doesn't care if the secret changes, it just means any
existing session gets invalidated (fine, since this is a dev/test deployment).

## Task 2 — Deploy

Run `npm run deploy` yourself (this runs `predeploy` first, which runs
`build:widgets` automatically — so both widgets get freshly bundled into the
deploy). Note the deployed URL it prints — you'll need `<that-url>/mcp` for the
next two tasks.

## Task 3 — Add it to Claude, test the three widgets

Add the deployed server as a custom connector in claude.ai (and/or Claude
Desktop) using `<deployed-url>/mcp`. Sign in for real through the OAuth flow.
Then try, one at a time, the three prompts from prompt 6's Task 4:
1. "Which products sold the most this quarter?" → should render the SalesChart bar chart.
2. "Show me Fatima Baqir's last few orders." → should render the OrdersTable.
3. "Place an order for customer 5, two of product 3." → should render the OrderForm, and submitting it should actually create an order (safe to do for real now — this is the live sandbox).

For each, note: did the right widget render? Does it look right (not broken/unstyled)? Does light/dark theme match the host?

## Task 4 — Add it to ChatGPT, repeat

Add the same deployed URL as a custom MCP connector in ChatGPT (Plugins/developer
mode). Try the same three prompts. ChatGPT and Claude don't have to behave
identically — note anywhere they genuinely differ (which widget renders, whether
theming matches, whether the OrderForm's `app.callServerTool` round-trip works the
same way).

## Task 5 — Write down the test checklist and differences

This is the one deliverable this prompt actually asks for in words ("give me a
test checklist... note anything that behaves differently between clients") — not
code, not something that goes in `NOTES.md`'s graded answers. Claude will draft
this checklist and the cross-client notes directly in the conversation, based on
what you observed in Tasks 3 and 4 — this one piece doesn't need to be typed in by
hand, since it's output, not step-folder code.
