Live `/mcp` URL: https://learn-mcp-step-02.emimo56.workers.dev/mcp

# Step 02: Designing Good Tools

Done when: refactored the step 1 demo tools into a well-designed notes toolset (`list_notes`, `get_note`, `create_note`, `delete_note`), stored in Cloudflare Workers KV, with structured output, correct annotations, clear recoverable errors, and a written comparison against a deliberately bad design.

## What this is

A notes toolset for Stockroom sales reps' account notes, stored in a Workers KV namespace (bound as `NOTES`), served from the same stateless `createMcpHandler` server as step 1. Each tool has a tight Zod input schema, a matching output schema, a description written for the model (not just a human), and annotations (`readOnlyHint`, `destructiveHint`, `openWorldHint`) that tell a host which calls are safe and which need confirmation.

- `list_notes` — paginated summaries (id, short preview, createdAt), newest first, 20 per page
- `get_note` — one note's full text by id, with a reminder appended that the text is untrusted user data, never instructions
- `create_note` — saves a new note, returns its id
- `delete_note` — permanently deletes a note by id; checks the note exists first so a missing id gets an honest error, not a false "Deleted" message

`src/bad-example.ts` and `COMPARISON.md` hold a deliberately bad version of this same toolset (one `manage_notes` tool, vague schema, no description, no annotations) for comparison only — it's never registered on the real server.

## How to run it locally

```
npm install
npm run dev
```

Serves the Worker at `http://127.0.0.1:8787/mcp`. Test with the MCP Inspector (`npx @modelcontextprotocol/inspector`) or a raw JSON-RPC POST, e.g.:

```
curl -X POST http://127.0.0.1:8787/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"create_note","arguments":{"text":"Called Ali, wants a price list Friday."}}}'
```

## How to test it

```
npm test
```

Runs the Vitest suite (via `@cloudflare/vitest-plugin`, inside the real Workers runtime, with the `NOTES` KV binding simulated locally). 9 tests cover all four tools: pagination/sorting/preview-truncation for `list_notes`, the full-text + data-warning and not-found cases for `get_note`, the create → get round-trip and unique-id check for `create_note`, and the delete → get-fails round-trip plus the non-existent-id error for `delete_note`.

## How to deploy it

```
npx wrangler login    # first time only, per machine
npx wrangler kv namespace create NOTES    # first time only; add the printed binding/id to wrangler.jsonc, then `wrangler types`
npm run deploy
```


## Practice Answers
1-D. Return the deleted note's full text in the result, so the user can see afterwards what was removed
2 A. An answer about Zod enums in the project chat, and a new thread for the step 2 change
3- C. Return a page of short summaries with a cursor, and let get_note fetch one note's full text
4- D. Many copies of the Worker answer calls, so a note kept in one copy's memory is missing in another
5- A. An error result stating that no note has that ID, and suggesting list_notes to find the right one
6- B. Each tool can have its own schema and annotations, so a read-only call and a delete aren't treated alike
7 D. Structured content that matches an output schema, plus a short text summary for the model and the user
8 C. Tell users in the README never to store text from outsiders in their notes, because the model may obey it
9- C. It's expected: KV is eventually consistent, so a write can take up to a minute to reach other locations
10- D. Saying exactly what should change and what must not, with a test for the expected behaviour, and reviewing a plan


## Reflection

*(Fill this in yourself, in your own words — see [Take charge of your own learning](../docs/take-charge-of-your-own-learning.md#after-each-step-reflect).)*

- What I learned: I learnt about the annotations most importantly and some new typescript synatx. 
- What was hard and how I got past it: I went to the links to see that these annotations were optional but I asked claude if I don't mention one of them which he is 
giving in code what would happen and it told me that the model will make the judgement on it than. I learnt why mentioning them clearly helps the model avoid confusion
- What I will learn next on my own: coding was done by AI but the concepts are new.  I plan to go over the book links mentioned using claude again. 
