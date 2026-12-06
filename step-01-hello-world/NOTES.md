Live `/mcp` URL: https://learn-mcp-step-01.emimo56.workers.dev/mcp

# Step 01: Hello World: A Minimal Remote MCP Server on Cloudflare

Done when Built and deployed the smallest useful remote MCP server: two small tools, written in TypeScript, running on Cloudflare Workers, and connected to Claude and ChatGPT.

## What this is

A minimal remote MCP server on Cloudflare Workers, serving Streamable HTTP at `/mcp`, with two tools: `greet` and `get_time`. Built with Cloudflare's stateless `createMcpHandler` (from `agents/mcp/server`) and MCP SDK v2 (`@modelcontextprotocol/server`).

## How to run it locally

```
npm install
npm run dev
```

This starts `wrangler dev`, serving the Worker at `http://127.0.0.1:8787/mcp`. Test it with the MCP Inspector (`npx @modelcontextprotocol/inspector`), adding a Streamable HTTP server pointing at that URL, or with a raw JSON-RPC POST:

```
curl -X POST http://127.0.0.1:8787/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"greet","arguments":{"name":"World"}}}'
```

## How to test it

```
npm test
```

Runs the Vitest suite (via `@cloudflare/vitest-plugin`, inside the real Workers runtime). The one test fires 20 concurrent `greet` calls with different names and checks each response carries its own name back — proof the server keeps no state between requests, since a fresh `McpServer` is built per request inside the `createMcpHandler` factory rather than once at module load.

## How to deploy it

```
npx wrangler login    # first time only, per machine
npm run deploy
```

The first deploy on a brand-new Cloudflare account also needs a one-time `workers.dev` subdomain, registered once from the Cloudflare dashboard (Workers → onboarding) before `wrangler deploy` will succeed.

## What would break without the per-request factory

If `buildServer()` were called once at module level and the resulting `McpServer` reused across every request (instead of being passed, uncalled, to `createMcpHandler` as a factory), concurrent requests would share one in-memory tool registry and request-handling state. Since the Workers runtime can and does serve multiple in-flight requests on the same isolate, two overlapping `greet` calls could race and one request's result leak into another's response — exactly what the 20-concurrent-request test above guards against. Building fresh per request is what makes "any copy of the Worker can answer any request" (the 2026-07-28 spec's stateless model) actually safe.

## Reflection

- What I learned: that mcp server are stateless and they are separate for each request. when request is responded they end
- What was hard and how I got past it: A couple of TS things were new, I used claude to learn about them and also ran through debugger to understand. Some functions were taking big configs which were confusing so I right clicked in VS code to look at the actual API call
- What I will learn next on my own: I learnt and saw how MCP server is built from code and tools attached to it. I have to run
this through debugger and read on it some more to understand well. 
