# Prompt 6 — Let the model choose

Goal: the model (Claude/ChatGPT) decides which tool to call — and therefore which
widget renders — based only on the user's own words and the tool's `description`.
There's no new code structure here: no new files, no new `registerAppTool` calls.
This prompt is pure **prompt engineering on the server side** — making each tool's
`description` specific enough that the model reliably picks the right one, and
testing that with real phrasings once deployed.

## Task 1 — Understand why this matters (no code)

The model never looks at your TypeScript, your Zod schema names, or your widget's
React code to decide which tool to call. It only ever sees:
- the tool's `name`
- its `description`
- its `inputSchema` (field names, types, and any `.describe()` text on them)

If two tools' descriptions are vague or overlapping, the model can pick the wrong
one even though the code behind both is perfectly correct — this is a prompt
problem, not a bug in `src/index.ts`. The fix is always to make the *words* more
specific about *when* to use this tool versus another, not to change any logic.

## Task 2 — Read and judge the three current descriptions

Open `src/index.ts` and re-read the three tools' `description` fields:
`list_orders` (~line 536), `get_sales_summary` (~line 661), `create_order`
(~line 701).

For each, ask: if someone asked a vague, real-world question — not a function
name — would it be obvious from the description alone that *this* is the tool for
that question? Note anywhere two tools' descriptions could both plausibly apply to
the same user question.

## Task 3 — Rewrite the three descriptions

Sharpen each description to name the *kind of question* it answers, and where
useful, explicitly rule out the others (the way `get_sales_summary`'s current text
already does: "use list_orders instead when you need to see individual orders").
Keep every description's wording, but tighten it — this task doesn't touch
`inputSchema`, `outputSchema`, `_meta`, or any handler code.

## Task 4 — Three test prompts, one per widget

Write down three example things a sales manager might actually type to Claude —
one that should trigger `list_orders` (table), one for `get_sales_summary` (chart),
one for `create_order` (form) — phrased the way a real person would ask, not as
tool names. These are for testing after the deploy in prompt 7 (the model's actual
tool-picking behavior can only be observed in a real client, not in a unit test).

## Task 5 — Build and verify

Only `typecheck` and `test` matter here (no widget code changed, so no
`build:widgets`/`typecheck:widgets` needed) — run them to confirm the description
edits didn't break any Zod schema or existing test expectation.
