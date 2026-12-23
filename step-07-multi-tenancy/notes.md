## Setting up the step-07 Neon branch and Hyperdrive config

### Part 1 — Create the Neon branch `step-07`

1. Go to [console.neon.tech](https://console.neon.tech/) and open your project.
2. Open the Branches tab, find the branch step-06 uses (check your step-06 Neon project for its name — it's whatever branch `step-06-neon-production/.dev.vars`'s `DATABASE_URL` points at).
3. Click Create branch, choose from that step-06 branch (so it starts with all 6 migrations already applied), and name it `step-07`.
4. Once created, open the new `step-07` branch and copy its connection string.

Use the **owner** (non-pooled) connection string for this — Hyperdrive does its own pooling, and only migration scripts use the owner string directly.

### Part 2 — Create the Hyperdrive config

Current `cf` creates and configures Hyperdrive in two steps, not one (`--caching-disabled` is now a separate `edit` step, not a flag on `create`). Run both in your own terminal, inside `step-07-multi-tenancy/`:

```powershell
npx cf hyperdrive create --name learn-mcp-step-07 --origin-scheme postgresql --origin-user step06_connector --origin-password "<password>" --origin-host "ep-snowy-mouse-boxee1jj.c-11.us-east-2.aws.neon.tech" --origin-port 5432 --origin-database neondb
```

```powershell
npx cf hyperdrive edit df097e811c824a438dbc1082ba23ecc3 --caching-disabled
```

Notes on the fields:
* `--origin-user step06_connector` — the connector role, not the owner. It already exists on the step-07 branch (branching copied it), so this reuses the same password that's in step-06's `.dev.vars` under `CONNECTOR_DATABASE_URL`.
* `--origin-host` — just the hostname from the step-07 connection string (the part between `@` and the first `/`), non-pooled, no `-pooler` suffix.
* The second command's id (`df097e811c824a438dbc1082ba23ecc3`) is what `create` printed. Caching is disabled, matching step-06's convention.

Result: Hyperdrive config `learn-mcp-step-07` is live, pointed at the step-07 branch. That id was wired into `step-07-multi-tenancy/cloudflare.config.ts`'s `HYPERDRIVE` binding.

### Part 3 — Local config files: which connection string goes where

Two local, git-ignored files, two different roles — this is the detail that's easy to get wrong:

* `step-07-multi-tenancy/.dev.vars` → `DATABASE_URL=<step-07 owner connection string>` — used only by local migration scripts (`npm run db:migrate`, etc.).
* `step-07-multi-tenancy/.env.local` → `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=<step-07 connector connection string>` — lets `cf dev`/tests simulate the Hyperdrive binding locally, so it must use the **same role Hyperdrive itself connects as** (`step06_connector`), not the owner:

  ```
  CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=postgresql://step06_connector:<step06_connector's password>@ep-snowy-mouse-boxee1jj.c-11.us-east-2.aws.neon.tech/neondb?sslmode=require
  ```

> [!TIP]
> `.env.local` uses `step06_connector` (correct, for simulating the Hyperdrive binding under RLS); `.dev.vars`'s `DATABASE_URL` stays on `neondb_owner` (correct, for migrations only).

Two mistakes hit along the way, worth remembering:

1. **Filename typo:** the file first got created as `env.local` (missing the leading dot) instead of `.env.local`, so Hyperdrive's local simulation silently couldn't find the connection string. If `cf dev` or tests complain about a missing Hyperdrive connection string, check the filename has its leading dot first.
2. **Wrong role, and an exposed password:** `.env.local` was briefly left on `neondb_owner` instead of `step06_connector`. Neon's owner role bypasses row-level security entirely, so the tenant-isolation tests correctly failed (a real RLS bypass, not a bug in the tenant code) — and the owner password got printed in plaintext in that failed test run's error output, visible in the chat transcript.

   **⚠️ Reminder (do this once step-07 is fully wrapped up): rotate/reset the `neondb_owner` password in the Neon console**, since it was exposed in this session's output.

## Diagram — the whole pipeline

![Diagram: .dev.vars/.env.local → cloudflare.config.ts → Worker → Hyperdrive (pooling, caching off) → Neon step-07 branch](diagrams/step07-hyperdrive-setup.svg)

At request time the Worker never talks to Neon directly — it asks Hyperdrive (bound via the id in `cloudflare.config.ts`), which pools the connection and forwards it to Neon's step-07 branch as `step06_connector`.

**Self-check — how much of the original three-bullet understanding was right: ~85%.** The two bullets about Hyperdrive sitting in front for pooling, and its returned id going into the config, were fully correct. The one gap: it's not the *same* connection string copied into both `.dev.vars` and `.env.local` — that mismatch (see Part 3 above) is exactly what caused the RLS bypass and the failed tenant-isolation tests.

## Prompt 2 — the tenancy decision record (`TENANCY.md`)

Read Neon's [multitenancy guide](https://neon.com/docs/guides/multitenancy) and book lesson [19.7](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/three-ways-to-keep-data-apart/) (plus 18.14 and 19.12 for the context-plan and testing sections), compared the three isolation models, and wrote the decision: shared schema + RLS stays the default for every company; a dedicated Neon project is reserved for an enterprise tier, only for a reason that can be written down (region requirement, scale, independent backups). No case favours schema-per-tenant over the other two.

**Checking the "every place this server touches company data" table against the actual code turned up three corrections to the first draft:**

1. `describe_schema` doesn't touch any store at all — it returns a hardcoded `SCHEMA_DESCRIPTION` constant. (First draft wrongly said it used `forTenant()`.)
2. `compare_designs` has a real scoping gap: its normalized-table query goes through `forTenant()`, but its `staging.flat_sales` query is completely unscoped — that table has no `org_id` column at all, so it can't be. Decision: remove this tool in prompt 3, since a tool that returns identical results regardless of company is inconsistent with a multi-tenant server, even though `flat_sales` holds demo data rather than another company's real rows.
3. `create_order` doesn't call `forTenant()` either — it opens its own `pool.connect()`/`BEGIN`/`set_config('app.tenant_id', ...)` directly, since it needs one connection across several statements before `COMMIT`. Decision: move it onto `forTenant()` in prompt 3/4 so every tenant transaction goes through one place.

**Three smaller open points added to the plan, all checked against the code and confirmed accurate:**
- `resolveTenant()` (the planned tenant module) needs to be `async`, because today's role lookup is a D1 call (`workerEnv.AUTH_DB.prepare(...).first()`).
- `tier` defaults to `"shared"` until prompt 4 adds the real `tenants` table — nothing in the codebase has a `tier` concept yet.
- The three negative tests prompt 3 asks for (removed member, demoted admin, a tool argument naming another company) genuinely don't exist yet: today's tests build identity directly via `connectAsIdentity()`, bypassing the `/mcp` route's live D1 recheck entirely, and no tool even accepts an org ID as input to test against.

No code was changed in this prompt — `TENANCY.md` is the plan prompt 3 onward implements.
