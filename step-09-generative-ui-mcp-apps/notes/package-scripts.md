# `package.json` scripts — what each one does

(`package.json` is strict JSON — no comment syntax — so this is where the explanations live instead.)

- `dev` — starts a local Worker for testing (`cf dev`, via Vite).
- `test` — runs the test suite inside a real Workers runtime (`vitest run`).
- `deploy` — publishes the Worker to your Cloudflare account (`cf deploy`).
- `typecheck` — generates Cloudflare's Worker types, then runs TypeScript's checker with no code emitted.
- `db:migrate` — applies the Neon migration files in `db/migrations/` to your main database.
- `db:migrate:all` — same, but loops over every tenant database (main + enterprise-acme).
- `embed` — generates embeddings for the policy documents (`policies/`) so semantic search can find them.
- `embed:products` — same, but for products (so `find_products` can match them by meaning).
- `seed:my-company` — seeds your own signed-in company's database with demo data.
- `seed:test-company` — seeds a *different* company's database, for cross-tenant testing.
- `check:query-filters` — a lint-like script that checks every query touching a tenant table actually scopes by `org_id`.
- `eval:retrieval` — runs the real retrieval-quality eval against Workers AI embeddings.
- `eval:retrieval:ci` — the CI-safe version (uses a fake test embedder, rolls back, never touches real data).

## Added in prompt 3 (widget build)

- `build:widgets` — runs `scripts/build-widgets.ts`, which builds every widget in `widgets/` as its OWN separate Vite build, so each lands as one self-contained `dist/widgets/<name>/index.html` (React + the `ext-apps` runtime inlined, no external files). It isn't one multi-entry Vite config — see the comment at the top of `scripts/build-widgets.ts` for why that broke with two widgets.
- `predeploy` — an npm convention: runs automatically right before `npm run deploy`, so widgets can never be stale or missing when you deploy. Just `npm run build:widgets` under the hood.
- `typecheck:widgets` — type-checks the widget React source (`widgets/**/*.tsx`) against its own `tsconfig.widgets.json`, which has a DOM lib the main Worker's `tsconfig.json` doesn't (and shouldn't) have.

### Why `build:widgets` must run before deploy

Your Worker's code (`src/widgets.ts`, from Task 5) imports a widget's HTML with `?raw` from the built output (`dist/widgets/hello/index.html`). If that file doesn't exist yet — or is stale, left over from an older version of your widget — one of two things happens: the build fails outright (file not found), or worse, it silently deploys an old widget because nothing forced a rebuild. `predeploy` is an npm convention: npm automatically runs it right before `deploy`, so there's no way to deploy without the widgets being freshly built first — you can't forget it.
