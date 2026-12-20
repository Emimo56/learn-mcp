# What "applying a migration" means

A migration file (`migrations/0001_better_auth_schema.sql`) is just a `.sql` script that creates the tables Better Auth needs (`user`, `organization`, `member`, etc.) inside a D1 database. Creating the database gives you an empty database with no tables. Applying the migration actually runs that SQL against it, so the tables exist. Without this step, your server would connect to a database that has nothing in it, and every auth query would fail.

D1 has two copies to apply to: a local one (used by `npm run dev` and your tests, stored on your machine) and the remote one (the real database in your Cloudflare account, used once deployed). You apply to both.

## Commands to run yourself, in order, inside `step-05-relational-databases/`

```
npm install
```

```
npx cf d1 create --name learn-mcp-step-05-auth
```

This prints a JSON block with a `"uuid"` field — copy that value into `cloudflare.config.ts`'s `AUTH_DB` `id`.

```
npx cf d1 migrations apply <the-uuid-you-just-got> --local
```

```
npx cf d1 migrations apply <the-uuid-you-just-got>
```

(no `--local` → this one runs against the real, remote database)

After that, typecheck and test:

```
npm run typecheck
```

```
npm test
```

Paste me the output if either one fails and I'll help you read it.

## `npm test` error: `Serialized Error: { code: 'ERR_RUNTIME_FAILURE' }`

That confirms it — the pinned Cloudflare tooling versions (copied straight from step-04) bundle a `workerd` runtime that only supports compatibility dates up to 2026-12-15, but `cloudflare.config.ts` sets `compatibilityDate: "2026-12-19"`. The runtime refuses to start because it's older than the date you're asking it to emulate.

**Fix:** upgrade the Cloudflare dev tooling in `package.json`. In the `devDependencies` block, change:

```
"@cloudflare/vite-plugin": "2.0.3",
"@cloudflare/vitest-plugin": "1.10.3",
```

to

```
"@cloudflare/vite-plugin": "2.2.0",
"@cloudflare/vitest-plugin": "1.13.0",
```

and

```
"cf": "^1.1.0",
```

to

```
"cf": "^1.2.0",
```

These newer versions bundle a newer `workerd` that supports dates through at least 2026-12-16/17 — enough to cover today's date.

Then run, in `step-05-relational-databases/`:

```
npm install
```

```
npm test
```

If `npm test` still complains the newest supported date is before `2026-12-19`, paste the new error and check what's actually available.

### In simple terms

Your `cloudflare.config.ts` tells the test runner to pretend it's December 19, 2026 (today) when it simulates the Cloudflare server — that's what `compatibilityDate: "2026-12-19"` means.

The tool that actually does that simulation is called `workerd`. It's not code you wrote — it comes bundled inside the `@cloudflare/vitest-plugin` package in `package.json`, and gets installed into `node_modules` when you run `npm install`.

Here's the mismatch:

- Step-04 was made on December 12, so its `package.json` pinned a version of `@cloudflare/vitest-plugin` that was current back then. That old version's bundled `workerd` only knows how to pretend to be dates up to December 15, 2026 — it was built before anything later existed.
- You copied that same `package.json` into step-05, so you got that same old `workerd`.
- But step-05's config asks it to pretend to be December 19 — 4 days past what that old tool even knows about.

It's like asking a 2026-12-15 calendar app to show you December 19 — it just doesn't have that page yet.

The fix isn't about your code — it's just telling `npm install` to fetch a newer version of that tool, one built after December 19, which will know about today's date. That's what bumping the version numbers in `package.json` does. Nothing else changes; your `src/` code is untouched.

So: edit those three version numbers in `package.json` as given above, then run `npm install` (to actually fetch the newer tool) and `npm test` again.

## What actually happened when these ran

```
npx cf d1 create --name learn-mcp-step-05-auth
npx cf d1 migrations apply bd852737-ff32-43d8-836b-68df0be4b1a7 --local
npx cf d1 migrations apply bd852737-ff32-43d8-836b-68df0be4b1a7
```

### `cf d1 create` — yes, that made a real remote database

That command talked to Cloudflare's API and created an actual D1 database in your Cloudflare account — a real cloud resource, with a permanent id (`bd852737-ff32-43d8-836b-68df0be4b1a7`). The JSON it printed back is just Cloudflare confirming what it made: its name, id, when it was created, etc. At that point it exists in the cloud, but it's completely empty — `"num_tables": 0`, as the JSON showed.

### The two `migrations apply` commands — same database id, two different physical copies

Here's the part that's easy to miss: the D1 database id is one identity, but it has two separate physical copies of its data, and each needs the migration run against it separately:

- **The remote copy** — the actual database sitting in Cloudflare's cloud, under your account. This is what your deployed Worker talks to once you run `cf deploy`.
- **The local copy** — a copy that lives only on your own machine (inside `.cloudflare/` or `.wrangler/` folders), used by `npm run dev` and by your tests. It simulates the same database locally so you don't need network access or touch real cloud data while developing.

Both copies share the same id/name so your code (`cloudflare.config.ts`) doesn't need to know or care which one it's talking to — that's decided by whether you pass `--local` or not.

So:

```
npx cf d1 migrations apply bd852737-ff32-43d8-836b-68df0be4b1a7 --local
```

This runs the `0001_better_auth_schema.sql` script against your local simulated copy — creating the `user`, `organization`, `member` tables there. This is what makes `npm run dev` and `npm test` work.

```
npx cf d1 migrations apply bd852737-ff32-43d8-836b-68df0be4b1a7
```

This runs the same script against the real, remote database in the cloud — creating the same tables there. This is what makes your deployed Worker (once you `cf deploy`) actually work, since it talks to the remote copy, not your laptop.

If you only ran the `--local` one, your tests would pass but a real deployment would crash the moment it tried to query a table that doesn't exist yet. If you only ran the remote one, your deployed server would work but `npm test`/`npm run dev` would fail locally. You need both, because they're genuinely separate storage — not two views of one thing.

## What `Copy-Item .dev.vars.example .dev.vars` does

It's just a file copy, same as copying a file in File Explorer. `.dev.vars.example` is a template checked into the repo — it has the name of the secret (`BETTER_AUTH_SECRET=...`) but a fake placeholder value, safe to commit. `.dev.vars` is the real file your Worker actually reads when running locally (`npm run dev`, `npm test`) — and it's git-ignored, so a real secret never gets committed.

`Copy-Item` just gives you a starting file with the right variable name already in it, saving you from typing `BETTER_AUTH_SECRET=` from scratch. You still need to open the new `.dev.vars` afterward and replace the placeholder text with a real random value — the copy alone doesn't do that part.
