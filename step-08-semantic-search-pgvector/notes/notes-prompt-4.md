# Prompt 4 — embeddings: code, purpose, and what each piece means

Covers what's been worked out so far in the Prompt 4 thread (adding Workers AI
to the server so it can embed text with `bge-m3`). Status as of writing: Tasks
1 and 2 are done — you've typed both into the project yourself, and typecheck
is clean. Tasks 3–7 are still ahead.

---

## Task 1 — Add the `AI` binding ✅ done

**Purpose:** gives the Worker access to Workers AI (the `bge-m3` embedding
model) through a typed binding — the same pattern as `AUTH_DB`, `SETTINGS_KV`
and `HYPERDRIVE` already in `cloudflare.config.ts`. No separate API key is
needed at request time; the binding handles auth.

**Manual step:** none needed here — unlike D1 or KV, Workers AI isn't a
resource you create with a `cf` command. It's already available on the
account; you just bind to it in config.

**The code** (goes inside `cloudflare.config.ts`'s `env: { ... }` block):

```ts
AI: bindings.ai({ dev: { remote: true } }),
```

**What it means:**
- `bindings.ai(...)` — the typed helper (from `cf/config`) that declares an
  `AI` binding, the same way `bindings.d1(...)`/`bindings.kv(...)` declare
  those resources.
- `dev: { remote: true }` — Hyperdrive can be *simulated* locally (that's what
  the `.env.local` connection strings are for). Workers AI has **no local
  simulation at all** — there's no fake `bge-m3` running on your machine. This
  flag tells `cf dev` "don't try to fake this one, actually reach the real
  Workers AI service on Cloudflare for it." Without it, `env.AI.run(...)`
  would just fail locally.

**Verification:** once the line is added, `npm run typecheck` should stay
clean and `env.AI` becomes a valid, typed property to use in code.

---

## Task 2 — `embed()` ✅ done — written as `src/embeddings.ts`

**Purpose:** one function that every caller — the future embed script,
`search_sales_policy`, `find_products`, `add_policy_document` — goes through,
so the "fail loudly if the model returns the wrong shape" check lives in
exactly one place, instead of being repeated (or forgotten) at each call site.

**The real bge-m3 shapes**, confirmed from the generated Cloudflare types
(`.cloudflare/types/index.d.ts`) rather than guessed:
- Input: `{ text: string | string[] }`
- Output is a **union** of several possible shapes the model can return: a
  synchronous embedding (`{ data: number[][], shape, pooling }`), a
  query-scoring result (`{ response: ... }`), and an async-queue response
  (`{ request_id: string }`, no `data` at all).

**The planned code:**

```ts
const EXPECTED_DIMENSIONS = 1024;

export async function embed(ai: Ai, text: string): Promise<number[]> {
	const result = await ai.run("@cf/baai/bge-m3", { text: [text] });
	if (!("data" in result)) {
		throw new Error("Workers AI returned an async-queue response instead of an embedding; this server always expects a synchronous result.");
	}
	const vector = result.data?.[0];
	if (!vector || vector.length !== EXPECTED_DIMENSIONS) {
		throw new Error(
			`Expected a ${EXPECTED_DIMENSIONS}-dimension embedding from @cf/baai/bge-m3, got ${vector?.length ?? "none"}.`,
		);
	}
	return vector;
}
```

**What it means:**
- `if (!("data" in result))` — TypeScript won't let you read `.data` off a
  union type unless you've proven which branch you're in. This is a runtime
  check that doubles as a type-narrowing check: everything after this line,
  TypeScript knows `result` has a `.data` property.
- Why treat the async-queue branch as an error at all: this server always
  calls bge-m3 synchronously (one short text at a time), so getting back a
  `request_id` instead of a vector means something unexpected happened — worth
  failing loudly on, not silently ignoring.
- `vector.length !== EXPECTED_DIMENSIONS` — the real "fail loudly" check the
  task asked for. `policy_passages.embedding` and `products.description_embedding`
  are both declared `vector(1024)` in the migration; Postgres would reject an
  insert of any other length anyway, but with a far less specific error. This
  catches the mismatch at the source, with a message that says exactly what
  was expected vs. what came back.
- `ai: Ai` — the parameter type matching the ambient `Ai` class from the
  generated Cloudflare Workers types (no import needed; it's global, like
  `D1Database` or `KVNamespace`).

**Status:** written to `src/embeddings.ts` exactly as planned above (minor
formatting differences only — same logic, same checks, same error messages).
Typecheck is clean.

---

## Task 5 — `npm run embed` script (`scripts/embed-policies.ts`)

**Purpose:** a one-time, on-your-machine script that reads the two companies'
policy documents, splits each into passages, embeds every passage, and loads
them into `policy_documents`/`policy_passages` — this is what actually
populates the database Prompt 2 designed and Prompt 3 migrated.

### What `npm run typecheck` does with this script

`package.json`'s `"typecheck": "cf workers types && tsc"`:
- **`cf workers types`** — regenerates `.cloudflare/types/index.d.ts` from
  the current `cloudflare.config.ts` bindings (this is where the `Ai` type
  used by `src/embeddings.ts` comes from). Runs first so `tsc` checks against
  up-to-date types.
- **`tsc`** — runs the TypeScript compiler in check-only mode (`noEmit`) over
  every `.ts` file `tsconfig.json`'s `include` covers, which is all of `src/`
  **and** `scripts/` — so `scripts/embed-policies.ts` gets typechecked too,
  not just the Worker's own code.
- For this script specifically: typecheck verifies `parsePassages()`'s return
  type, the script's own `embed()` function's `fetch()`/`json()` handling,
  and the `DOCUMENTS` array's shape — but it does **not** run the script or
  hit the network. It only catches type mistakes before `npm run embed` is
  ever actually run.

### `parsePassages()`

```ts
function parsePassages(text: string): { line: number; content: string }[] {
	return text
		.split("\n")
		.map((content, index) => ({ line: index + 1, content: content.trim() }))
		.filter((p) => /^\d+\./.test(p.content));
}
```
- `.split("\n")` — breaks the document into individual lines.
- `.map(...)` — tags each line with a 1-based `line` number (for citations)
  and trims whitespace.
- `.filter((p) => /^\d+\./.test(p.content))` — keeps only lines that start
  with a number and a period (`"1. Discounts over..."`), i.e. the actual
  numbered rules. Headings, blank lines and anything else get dropped.
- **Net effect:** one passage per numbered rule, each carrying the exact line
  number it came from in the source `.md` file.

### `embed()` inside this script — why it duplicates the logic in `src/embeddings.ts`

This script has its **own** `embed()` function, calling Workers AI over plain
`fetch()` instead of the `env.AI` binding `src/embeddings.ts`'s `embed()`
uses:

```ts
`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/baai/bge-m3`
```

**Why two different paths to the same model:**
- **`src/embeddings.ts`'s `embed(ai: Ai, text)`** runs *inside* the Worker
  (deployed, or under `cf dev` with `dev: { remote: true }`). A binding
  (`env.AI`) only exists inside a running Worker — Cloudflare injects it and
  handles authorization for you, no token or URL needed.
- **This script's `embed(accountId, apiToken, text)`** runs as a plain
  Node.js process on your own machine, *before* anything is deployed — there
  is no Worker running, so no binding exists to use. The only way a script
  outside a Worker can reach Workers AI is Cloudflare's REST API: a normal
  HTTPS `fetch()` to `api.cloudflare.com/client/v4/accounts/<id>/ai/run/...`,
  authenticated with a Bearer token (`WORKERS_AI_API_TOKEN`) instead of a
  binding.
- `/client/v4/` is not something computed — it's a fixed, hardcoded path
  segment that every Cloudflare REST API call uses (versioning prefix), same
  for every account and every Cloudflare API, not just Workers AI.
- Both functions end up enforcing the same 1024-dimension check — the script's
  copy exists because it has no access to the Worker's module (`src/`) at the
  point it runs; the duplication is small and intentional, not a bug.

---

## Why this matters for the rest of the prompt

Tasks remaining:
- Task 3 swaps in a deterministic *test* embedder so `npm test`/CI never needs
  real network access or a Cloudflare login.
- Task 4 writes the actual sales-policy text for two companies.
- Task 6 handles the `WORKERS_AI_API_TOKEN` secret safely.
- Task 7 explains why the same model must embed both the documents and the
  search query later — if the embedder changes between the two, cosine
  distance between them becomes meaningless even though the vectors are still
  1024 numbers long.
