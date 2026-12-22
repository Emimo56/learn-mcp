# Debugging this step's Vitest tests in VS Code (breakpoints, step-through)

Verified against Cloudflare's own docs on 2026-12-22:
[Workers Vitest integration → Debugging](https://developers.cloudflare.com/workers/testing/vitest-integration/debugging/),
last updated by Cloudflare on **Aug 20, 2026**.

This project's versions (`package.json`): `@cloudflare/vitest-plugin` 1.13.0, `vitest` 5.1.2. Cloudflare's
debugging page names no minimum version, so these are assumed compatible (they are current as of this writing).

## 0. The one setup mistake that silently breaks this (check this first)

`launch.json` below launches `${workspaceRoot}/node_modules/vitest/vitest.mjs`. `${workspaceRoot}` is **whatever
folder VS Code has open as its workspace root** — not necessarily this step folder.

This repo has **no root `package.json` or root `node_modules`** (see `AGENTS.md`: "There is no root workspace").
Each step folder (`step-06-neon-production/`, etc.) has its own `node_modules`, its own `vitest`, and runs
independently.

**So: if your VS Code window has the whole `learn-mcp` repo open as the workspace root**, `${workspaceRoot}` points
there, `node_modules/vitest/vitest.mjs` does not exist at that path, and the debug launch silently fails to find
Vitest (or runs a *different* copy of Vitest than the one this step actually uses) — breakpoints then never bind,
with no obvious error telling you why.

**Fix:** open `step-06-neon-production/` itself as the VS Code workspace folder (File → Open Folder... → pick this
folder specifically, not its parent). Put `.vscode/launch.json` (below) inside *this* folder, i.e.
`step-06-neon-production/.vscode/launch.json`. If you want to debug a different step later, do the same there —
this config is per-step, like everything else in this repo.

If you want to keep the whole repo open in one VS Code window (e.g. via a multi-root workspace) instead of
reopening folders, add `step-06-neon-production` as one of the workspace's root folders, and put this
`launch.json` inside its own `.vscode/`, not the parent's.

## 1. Create `.vscode/launch.json`

Inside `step-06-neon-production/.vscode/launch.json` (create the `.vscode` folder if it doesn't exist), paste
this **exactly** as Cloudflare's docs give it:

```json
{
	"configurations": [
		{
			"type": "node",
			"request": "launch",
			"name": "Open inspector with Vitest",
			"program": "${workspaceRoot}/node_modules/vitest/vitest.mjs",
			"console": "integratedTerminal",
			"args": ["--inspect=9229", "--no-file-parallelism"]
		},
		{
			"name": "Attach to Workers Runtime",
			"type": "node",
			"request": "attach",
			"port": 9229,
			"cwd": "/",
			"resolveSourceMapLocations": null,
			"attachExistingChildren": false,
			"autoAttachChildProcesses": false
		}
	],
	"compounds": [
		{
			"name": "Debug Workers tests",
			"configurations": [
				"Open inspector with Vitest",
				"Attach to Workers Runtime"
			],
			"stopAll": true
		}
	]
}
```

Don't rename or restructure this. In particular:

- `"cwd": "/"` on the **attach** config is deliberate — the Workers runtime (`workerd`) reports source paths
  relative to a virtual root, not your real filesystem. Changing this to your project path is a common mistake
  that breaks source-map resolution (breakpoints bind in the gutter but never actually pause).
- The two configs must be run **together**, as the **compound** ("Debug Workers tests") — not individually. The
  "launch" config starts Vitest with the inspector open; the "attach" config is what VS Code's debugger actually
  connects with. Starting only one of them will not work.

## 2. Run it

1. Open the **Run and Debug** panel (`Ctrl+Shift+D`).
2. At the top, pick **"Debug Workers tests"** from the dropdown (it only appears once `launch.json` exists and
   this folder is the workspace root — see step 0).
3. Set a breakpoint (click in the gutter) on a line inside a test file, e.g. in `test/index.test.ts` or
   `test/connector-role.test.ts`, on a line you know will execute (not inside an `if` branch that might be
   skipped).
4. Press the green ▶ (start debugging) with "Debug Workers tests" selected.
5. VS Code opens an integrated terminal running Vitest with `--inspect=9229 --no-file-parallelism`, then attaches
   its debugger to that inspector port.

Vitest will run every test file in the project (same as `npm test`, just unparallelized and with the inspector
attached) and should pause at your breakpoint when that line runs.

## 3. If the breakpoint still isn't hit

In order of likelihood, given this project's layout:

1. **Wrong workspace root (step 0, by far the most common cause here).** Confirm: in the integrated terminal that
   opens when you start debugging, check the path it's running `vitest.mjs` from. If it's not inside
   `step-06-neon-production`, that's the bug — reopen this folder as the workspace root.
2. **Started "Open inspector with Vitest" alone, not the "Debug Workers tests" compound.** Running just the launch
   config starts Vitest but nothing attaches a debugger to it, so breakpoints are never registered against a live
   session. Always pick the compound from the dropdown.
3. **Port 9229 already in use** by a previous debug session that didn't fully stop (common after a crashed test
   run or closing the terminal instead of stopping the debugger). Symptom: the "attach" config fails immediately,
   or attaches to a stale/orphaned process instead of your new run. Fix: stop any lingering `node`/`vitest`
   process (Task Manager, or `Get-Process node | Stop-Process` in PowerShell — careful if you run other Node
   processes too), then start the compound again.
4. **The breakpoint is on a line that genuinely doesn't run** for the test(s) Vitest executes — e.g. inside an
   `it.skip`, a branch an early `if` short-circuits, or a file excluded by `vitest.config.ts`. Confirm first with a
   breakpoint on the very first line of a `beforeAll` or the first `it(...)` block, which must run.
5. **Hollow/gray breakpoint dot instead of solid red**, after starting debugging: this means VS Code set the
   breakpoint but hasn't matched it to loaded, source-mapped code yet. Usually means the attach step didn't
   actually connect (re-check #1–#3) or the file you set the breakpoint in isn't the one actually being executed
   (e.g. you edited a copy, or there's a stale build). It is *not* a sign the breakpoint is fine and will "catch up
   later."
6. **Running `npm test` in a separate terminal instead of through the debug panel.** `npm test` (`vitest run`) on
   its own never opens an inspector and is a completely separate process from whatever the debugger is attached
   to — breakpoints set in VS Code have no effect on it. Only the process started by the "Debug Workers tests"
   compound is debuggable.
7. **Multiple Vitest config projects / workspaces.** This step has a single `vitest.config.ts`, so this shouldn't
   apply here — but if you ever add a multi-project Vitest setup, confirm the inspector port isn't claimed by a
   different project's run.

If none of that explains it, add a literal `debugger;` statement on the line in question as a sanity check: if
the debugger still doesn't pause there even with `debugger;` present (and the session is otherwise running, i.e.
test output is appearing in the terminal), the debugger genuinely isn't attached to that process — re-check #1–#3.
If `debugger;` *does* pause but your gutter breakpoint on the same line doesn't, that points to a source-map
mismatch between the compiled code and the `.ts` file you're editing (rare on a simple step like this one; check
you don't have a stray `dist/` or cached build being loaded instead).

## 4. Optional: a different inspector port

Only needed if port 9229 is reserved by something else on your machine. Change **both** the `args` in
`"Open inspector with Vitest"` (`"--inspect=<port>"`) and the `"port"` in `"Attach to Workers Runtime"` to the
same new port. Cloudflare's docs show this alternative too (using `3456` as an example), either as a CLI flag
(`vitest --inspect=3456 --no-file-parallelism`) or in `vitest.config.ts`:

```ts
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [
		cloudflareTest({
			// ...
		}),
	],
	test: {
		inspector: {
			port: 3456,
		},
	},
});
```

If you set it in `vitest.config.ts`, update `launch.json`'s two `9229`s to match — they all have to agree.

## References

- [Cloudflare Workers docs: Vitest integration → Debugging](https://developers.cloudflare.com/workers/testing/vitest-integration/debugging/)
- [Cloudflare Workers docs: Vitest integration → Known issues](https://developers.cloudflare.com/workers/testing/vitest-integration/known-issues/) (unrelated to debugging specifically, but worth knowing: coverage, fake timers, WebSockets and a few other caveats of this test setup)
