# Personal Memory MCP Server

A private, persistent memory store that AI assistants can read and update through the Model Context Protocol (MCP).

> **You must host your own copy.** This repo is shared as source code only. Nobody hosts it for you. To use it, you deploy your own instance (Vercel, or any Node.js host you run yourself), with your own storage and your own `MEMORY_TOKEN`. Don't use anyone else's deployment, and don't share your token.

## What you need

- A GitHub account (to fork or import this repo)
- A free Vercel account, or your own server running Node.js 20+
- A Redis-compatible store. On Vercel, add an Upstash Redis database from the Storage tab (the free plan is enough for personal use).

## Deploy on Vercel

1. **Fork or import the repo**: fork it on GitHub, then go to [vercel.com/new](https://vercel.com/new) and import your fork.
2. **Add a database**: in the project, open the **Storage** tab and create an **Upstash Redis** (or KV) database. Connect it to the project for Production, Preview, and Development.
3. **Set your token**: Project Settings → Environment Variables → add `MEMORY_TOKEN` with a long random value (e.g. `openssl rand -hex 32`). Keep it secret. Anyone with this token can read and write your memory.
4. **Turn off Deployment Protection** for this project (Settings → Deployment Protection), so MCP clients can reach `/api/mcp`. The token is what protects your data.
5. **Deploy** (redeploy after changing environment variables).

## Self-hosting

Any host that runs Next.js and can reach a Redis-compatible database will work. Set `MEMORY_TOKEN` and the database connection variables, then run `npm install`, `npm run build`, and `npm start`. Put it behind HTTPS, since MCP clients require it.

## MCP endpoint

```
https://<your-deployment>/api/mcp
```

Every request must include:

```
Authorization: Bearer <your-MEMORY_TOKEN>
```

To connect a client such as Composio, add a custom MCP server with that URL, use the API key option with header name `Authorization` and prefix `Bearer`, and paste your token.

## Tools

| Tool | Purpose |
|------|---------|
| `get_profile` | Return all current facts, newest first |
| `search_memory` | Ranked search over current facts (see below) |
| `add_memory` | Create a new fact |
| `update_memory` | Create a new fact and mark the old one superseded |
| `delete_memory` | Permanently delete a fact by ID (new in 1.1.0, no history kept) |

The original four tools keep their exact names, inputs and outputs, so
existing clients keep working unchanged; `delete_memory` is purely additive.
When a fact is updated, the old version is kept for 4 hours and then removed
automatically. Deleting is immediate and permanent — use `update_memory`
for corrections, `delete_memory` only when a fact should be gone entirely.

### Search

`search_memory` takes the same single free-text `query` and returns the same
array of facts as before, but results are now ranked by relevance
(tokenised BM25-style scoring with light stemming and prefix matching)
instead of plain substring matching. Anything the old substring search
matched still matches and ranks first; word-order, plural and partial-word
matches are now found too.

Honest note: this is **not** embedding/semantic search. The deployment only
has `MEMORY_TOKEN` and KV configured — no embedding-provider key — so true
semantic search would mean adding a new keyed (usually paid) dependency and
backfilling vectors for every fact. Ranked keyword search covers the
practical gap at personal-memory scale with zero new keys, cost or
migration. If you later add an embeddings key, `lib/search.ts` is the one
place to swap in vector ranking behind the same tool schema.

## Admin UI

Open `/admin` on your deployment to browse, search, add, edit and delete
facts in the browser. It is protected by the same `MEMORY_TOKEN`: you enter
it once, the server sets an `httpOnly`, `SameSite=Strict` session cookie
(8 hours), and every `/api/admin/*` request requires that cookie or the
Bearer token. The token is never stored in page JavaScript or
localStorage, admin responses are `no-store`/`noindex`, and mutations
require a custom header as a CSRF guard. There is no unauthenticated way to
read or change facts. Edits in the admin UI use `update_memory` semantics
(new fact supersedes the old); deletes are permanent and ask for
confirmation first.

## Development

```bash
npm ci
npm test        # vitest, in-memory KV fake — never touches real data
npm run typecheck
npm run build
```

## Security notes

- Your memory data lives only in your own database. This repo contains no data and no secrets.
- Never commit `.env` files or tokens. `.gitignore` excludes common secret files, but check before you push.
- Treat the token like a password, and rotate it if it leaks.

## License

MIT. See [LICENSE](./LICENSE). You can use, copy, modify, and redistribute this code for any purpose, including commercial use, as long as the copyright notice is kept.
