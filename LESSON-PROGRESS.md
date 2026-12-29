# Lesson progress

- **Step:** 08 — Search by Meaning with pgvector
- **Prompt:** 8 of 8 — the last prompt of step 8 — fully done, including all 4 screenshots (`claude.png`/`chatgpt.png` cited, `claude-abstain.png`/`chatgpt-abstain.png` abstentions). Deployed to `https://learn-mcp-step-08.emimo56.workers.dev/mcp`. Live-tested across Claude Desktop and ChatGPT, and across two companies (same question, each correctly got its own rule).
- **Next:** go through step 8's submission checklist together, item by item (not yet started).
- **To check again:**
  - Confirm the GitHub Actions run actually passes once pushed (not yet observed — can't verify a CI run without a push).
  - `eval-retrieval-ci.ts`'s known limitation: can't evaluate a dedicated-tier company (only shared-tier) — revisit if one is ever added to `retrieval.json`.
  - A transient server error self-recovered on retry during Claude Desktop testing (abstention test) — not yet investigated, noted to watch.
