# Bad design vs. good design: `manage_notes` vs. the real notes toolset

`src/bad-example.ts` defines `manage_notes`, a deliberately badly designed tool, for comparison only — it is never registered on the real server. This file explains why the real toolset (`list_notes`, `get_note`, `create_note`, `delete_note` in `src/index.ts`) gets called correctly by the model far more reliably.

| `manage_notes` (bad) | The real toolset (good) | Why it matters |
| --- | --- | --- |
| One tool, name `manage_notes`, with an `action: "list" \| "get" \| "create" \| "delete"` parameter | Four tools, each named for exactly what it does | The model picks a tool from its name and description alone (lesson 17.2). `manage_notes` tells it nothing about *when* to use it; `delete_note` tells it immediately. |
| No `title`, no `description` at all | Every tool has a specific description: what it does, when to use it, what to call next | Descriptions are prompts. No description means the model is guessing from the name alone. |
| `data: z.any()` — accepts literally anything | Each tool has its own tight schema (`z.string().min(1).max(2000)`, etc.) | `z.any()` throws away every guarantee Zod normally gives you. A typo like `data.ide` instead of `data.id` fails silently with `undefined`, not a clear validation error (lesson 14.5). |
| No `outputSchema`, no `structuredContent` — just a raw JSON string stuffed into `content[0].text` | Every tool has an `outputSchema` and returns `structuredContent` alongside a short text summary | Nothing downstream (a widget, another tool, the model itself) can rely on a stable shape. Lesson 14.5/17.2: structured content is for code to parse; the text is for the model/user to read. |
| `list` returns **every** note's full text in one shot, no paging | `list_notes` returns short previews, 20 at a time, with a cursor | Practice question 3's exact scenario: long conversations get slower and the model starts losing track of earlier instructions once results aren't paginated. |
| No annotations at all — `list`, `get`, `create`, and `delete` are indistinguishable to the host | Each tool has accurate `readOnlyHint`/`destructiveHint`/`openWorldHint` | Practice question 1's exact scenario: a host has no way to know that `action: "delete"` is destructive, so it can't ask for confirmation before an irreversible call. |
| `get` on a missing id returns `raw!` — i.e. the string `"null"` from `JSON.parse`'s perspective, or crashes if KV is empty — no clear error | `get_note` on a missing id returns a tool error naming the problem and the next step | Lesson 17.3: a vague or crashing failure leaves the model guessing; a clear tool error lets it recover (e.g. by calling `list_notes`). |
| `delete` on a missing id still returns `"done"` | `delete_note` checks existence first and returns an honest error if there's nothing to delete | A false "success" message is worse than an error — it tells the model something happened that didn't. |

## The one-line test

Lesson 17.2 asks: *"Would a new colleague know when to use this tool, from its description alone?"* `manage_notes` has no description, and its one `action` string could mean four completely different operations, with completely different risk levels, hidden behind one undifferentiated schema. Each of the four real tools answers that question on its own — which is exactly why splitting one broad tool into several narrow ones (practice question 6) makes the model's job easier, not harder.
