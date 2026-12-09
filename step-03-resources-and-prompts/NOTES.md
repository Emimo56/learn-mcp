Live `/mcp` URL: https://learn-mcp-step-03.emimo56.workers.dev/mcp
# Step 03 notes

## Why MCP prompts are rarely used today, and how a skill served over MCP (step 10) differs

`summarize_notes` is an MCP **prompt**: a named, reusable message template with one optional
argument (`tag`). Picking it doesn't summarize anything by itself — it just hands back a
canned sentence ("Summarize the notes tagged \"work\", using the notes tools and resources
available.") that stands in for what a person would have typed by hand. The model then does the
real work by calling the existing `list_notes`/`get_note` tools, or reading `note://{id}`
resources, on its own.

**Who picks it.** A prompt is picked by a **person**, usually from a slash-command-style menu the
*client* builds from `prompts/list`. The server never decides to run one — it only waits to be
asked for it by name (`prompts/get`). A skill, by contrast, is picked by the **model**: it reads
the skill's short description (the same way it reads a tool's description) and decides for itself,
mid-reasoning, whether the skill is relevant to what it's currently doing.

**When it loads.** A prompt's text is only fetched the moment a person explicitly selects it from
the menu — nothing happens before that click. A skill can load at any point the model judges it
useful, without the person needing to know the skill exists or to ask for it by name. That matters
for Stockroom's sales reps: a rep who has never heard of "the summarize skill" still benefits from
it, because the model reaches for it on its own when the situation calls for it.

**Why a skill works better across clients.** A prompt's entire usability depends on the *client*
choosing to build a menu UI for `prompts/list` and `prompts/get` — and client support for this
varies a lot: some clients show prompts as slash commands, some don't surface them at all. A skill
is served as a `skill://` **resource**, read with the same `resources/read` call this step already
implements for notes. Any client that already supports resources — which is a much more
consistently implemented primitive — already supports skills, with no extra menu UI required. So
the same mechanism (resources) that makes `note://{id}` work reliably in both Claude and ChatGPT is
what step 10 reuses to make skills reliable too, instead of depending on each client's own,
inconsistent prompt-menu implementation.

**In short:** prompts put the person in the loop to pick a known procedure by name; skills put the
model in the loop to find the right procedure on its own, and they travel more reliably because
they ride on resources instead of a client-specific menu.

## Tool, resource or prompt? A review of every feature in `src/index.ts`

| Feature | Primitive | Why |
|---|---|---|
| `list_notes` | Tool | The model needs this mid-reasoning, on its own initiative, to decide which note to look at next — a resource can't be fetched that way, since only the app or user chooses to attach one. |
| `get_note` | Tool | Same reason as `list_notes`: the model follows up on a `list_notes` result by choosing an id itself and asking for that note's text, as one step in its own tool-calling loop. |
| `create_note` | Tool | A write with a side effect (it changes stored data). Resources are read-only and prompts don't touch data at all, so a tool is the only primitive that fits. |
| `delete_note` | Tool | Same reasoning as `create_note`, and destructive, so `destructiveHint: true` is set — nothing about "deleting a note" is a thing a person picks from a menu or a thing the app attaches to context. |
| `note://{id}` | Resource | The app or the user, not the model, decides to attach a note's full text to the conversation (e.g. "attach this note" in a client's UI). That's the resource primitive's whole reason to exist. |
| `summarize_notes` | Prompt | A person picks it by name, optionally filling in a tag, and gets back a canned instruction. The server does no summarizing itself — see the section above. |

**Why `list_notes`/`get_note` (tools) and `note://{id}` (a resource) coexist on the same data —
on purpose, not duplication.** They serve two different choosers. The model calls `list_notes`
and `get_note` as steps inside its own reasoning, deciding for itself when it needs a note's
content to answer the user. The app or user, separately, can attach a `note://{id}` resource to
give the model that same content *without* it needing to call a tool at all — useful for a client
UI that lets a rep literally say "use this note" before the model starts reasoning. Both
`listNotesPage`/`getNote` share one KV-reading implementation (see `src/index.ts`), so this isn't
duplicated code, just the same data reachable through two different protocol-level doors — exactly
what this step's README promises: "the same data is reachable all three ways."

**What should move.** `summarize_notes`, as a prompt, is the weakest fit of the three primitives
used here, for the same reason argued above: a sales rep has to already know the prompt exists and
pick it from a client's menu, and not every client even renders one. Once step 10 (skills served
over MCP) exists in this server, `summarize_notes` is a better fit as a **skill**: the model would
reach for it on its own, mid-conversation, without the rep needing to know it's there or how to
invoke it, and it would work the same way across Claude and ChatGPT because skills ride on
resources rather than each client's own prompt-menu implementation. Nothing else here should move —
the four tools and the resource are each the right primitive for what they do.

## Testing evidence: claude.ai supports resources and prompts; ChatGPT supports neither

Deployed to `https://learn-mcp-step-03.emimo56.workers.dev/mcp` and tested in both claude.ai (web)
and ChatGPT, with screenshots in this folder (`claude-*.png`, `chatgpt-*.png`).

**Tools — work in both clients.** `learn-mcp-step-03` shows up as a connector in each, and asking
the model to create, list, get or delete a note (naming the `create_note`/etc. tool and connector
explicitly, to avoid colliding with each client's own notes-like features) correctly calls the
deployed server. See `claude-create-note.png`, `claude-list-notes.png`, `claude-get-notes.png`,
`claude-delete-note.png` and the matching `chatgpt-*.png` files.

**Resource (`note://{id}`) — works in claude.ai, not in ChatGPT.**
- **claude.ai:** asking it to "Read the resource note://<id> from learn-mcp-step-03" triggers a
  genuine MCP `resources/read` call — the transcript shows "Loaded tools, reading resource" with a
  distinct **Read resource** action, separate from the notes tools (`claude-read-resource.png`).
  The one failure recorded there is expected, not a bug: it tried to read a note that had just been
  deleted in the previous step.
- **ChatGPT:** the same prompt gets an explicit refusal — "The learn-mcp-step-03 connector exposes
  a `get_note` tool but does not expose a resource-reading tool for `note://` URIs" — and it falls
  back to calling `get_note` instead (`chatgpt-read-resource.png`). ChatGPT's custom-connector UI
  has no path to `resources/read` today.

**Prompt (`summarize_notes`) — works in claude.ai, not in ChatGPT.**
- **claude.ai:** typing `/summ` in the message box lists `mcp__learn-mcp-step-03__summarize_notes`
  in the slash-command menu (`claude-summarize-notes.png`); running it with the server deployed
  correctly calls `prompts/get`, then the model follows the returned instructions by calling
  `list_notes` and summarizing the result (`claude-summarize-notes-2.png`).
- **ChatGPT:** asking it to "run the summarize_notes prompt from learn-mcp-step-03 with tag work"
  gets "The `summarize_notes` prompt is not currently exposed, so I can't execute it directly" —
  it falls back to summarizing manually from its own tool calls rather than ever calling
  `prompts/get` (`chatgpt-summarize-notes.png`).
- **Verified independently with the MCP Inspector**, run locally against the deployed server
  (`npx @modelcontextprotocol/inspector --server-url https://learn-mcp-step-03.emimo56.workers.dev/mcp --transport http`):
  - **Resources tab** — `note://{id}` listed under "URIs (1)", and reading it returned the note's
    text plus the data warning, confirmed by two successful `RESOURCES/READ` entries in the message
    log (`inspector-resources-tab.png`).
  - **Prompts tab** — `summarize_notes` listed with its optional `tag` argument correctly rendered
    (not marked required), and "Get Prompt" returns the expected `messages` array
    (`inspector-prompts-tab.png`).
- **Conclusion:** `resources/list`, `resources/read`, and `prompts/get` all work correctly on the
  server — confirmed independently by the Inspector. The client gap is real but asymmetric:
  claude.ai surfaces both resources and prompts through its own UI (a "Read resource" action and a
  slash-command menu), while ChatGPT's custom-connector support currently covers only tools,
  falling back to manual reasoning for anything the server offers as a resource or prompt. This is
  exactly the kind of client-support gap this step's README anticipated, and it is why the notes
  tools and the `note://{id}` resource deliberately coexist on the same data (see the "Tool,
  resource or prompt?" review above): the tools are the one path to that data that works
  everywhere.


Practice:
1- D
2- A
3- B
4 - C
5 - D
6 - A
7 - B
8 - C
9 - D
10 - A

## Reflection

- What I learned: about resources, prompts 
- What was hard, and how I got past it: the flow was hard, checked the links / resources given in the step
- What I will learn next on my own: moving to next part step 04
