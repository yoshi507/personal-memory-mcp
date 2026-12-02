# Personal Memory MCP Server

A private, persistent memory store for AI agents.
Deployable to Vercel in four steps. Uses Vercel KV for storage and Streamable HTTP transport.

## Deploy

1. **Import the repo into Vercel**: go to [vercel.com/new](https://vercel.com/new) and import this GitHub repository.
2. **Add Vercel KV**: in the project dashboard, open the **Storage** tab, create a **KV** database, and connect it to the project. Vercel injects `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically.
3. **Add the auth token**: Project Settings → Environment Variables → add `MEMORY_TOKEN` with a long random value (e.g. `openssl rand -hex 32`). Apply it to Production, Preview, and Development.
4. **Deploy**.

## MCP endpoint

```
https://<your-project>.vercel.app/api/mcp
```

Every request must include:

```
Authorization: Bearer <your-MEMORY_TOKEN>
```

## Adding to Composio

Add a custom MCP server with the URL above, Streamable HTTP transport, and the `Authorization: Bearer <your-MEMORY_TOKEN>` header. Then enable the four tools.

## Tools

| Tool | Purpose |
|------|---------|
| `get_profile` | Return all current facts, newest first |
| `search_memory` | Case-insensitive search over current facts |
| `add_memory` | Create a new fact |
| `update_memory` | Create a new fact and mark the old one superseded (history kept) |

Nothing is ever deleted. Updates only set `superseded_by` on the old fact.
