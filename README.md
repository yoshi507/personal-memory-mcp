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

**Linux ARM / Raspberry Pi:** supported — this is a web service with no architecture-specific binaries in the repo, so it self-hosts fine on arm64 (e.g. a Raspberry Pi running 64-bit Raspberry Pi OS) with arm64 Node.js 20+. `npm install` picks the linux-arm64 builds of Next.js's native dependencies automatically.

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
| `get_profile` | Return current facts, newest first (paginated, see below) |
| `search_memory` | Ranked search over current facts (paginated, see below) |
| `add_memory` | Create a new fact |
| `update_memory` | Create a new fact and mark the old one superseded |
| `delete_memory` | Permanently delete a fact by ID (new in 1.1.0, no history kept) |

Existing clients keep working unchanged: tool names are the same, and
calling `get_profile` / `search_memory` exactly as before (no pagination
arguments) returns exactly what it returned before.
When a fact is updated, the old version is kept for 4 hours and then removed
automatically. Deleting is immediate and permanent — use `update_memory`
for corrections, `delete_memory` only when a fact should be gone entirely.

### Pagination (1.3.0)

As a profile grows, returning every fact in one tool result can exceed
what some MCP clients will show — the response gets truncated and the
rest is unreachable. `get_profile` and `search_memory` therefore accept
optional `limit` and `offset` parameters:

- **Neither parameter** — original behaviour: all facts / all matches as
  a bare JSON array.
- **Either parameter** — one page, as an object:
  `{facts|results, total, returned, offset, limit, has_more, next_offset}`.

To read the whole profile in pages, call `get_profile` with e.g.
`{"limit": 10, "offset": 0}`, then repeat with `offset` set to the
previous response's `next_offset` while `has_more` is `true`
(`next_offset` is `null` on the last page). Same for `search_memory`
with `{"query": "...", "limit": 10, "offset": 0}`.

Defaults and clamping (values are clamped, never rejected): `limit`
defaults to 20 when paging and is clamped to 1–100; `offset` defaults
to 0 and is clamped to ≥ 0. The response reports the effective
`limit`/`offset` used. An offset past the end returns an empty final
page, not an error.

Note for Composio users: if your custom tool was created before 1.3.0,
refresh/re-import the tool schema in Composio so `limit`/`offset` show
up as parameters; until then calls without them keep working as before.

### Search

`search_memory` takes a single free-text `query` (plus optional
`limit`/`offset`, see Pagination above) and, without pagination
arguments, returns the same array of facts as before, ranked by relevance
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

## Changelog

- **1.3.0** — Optional `limit`/`offset` pagination on `get_profile` and
  `search_memory` (see Pagination above), so clients that truncate large
  tool results can page through the whole profile. Fully backwards
  compatible: no-argument calls return exactly what they did before.
- **1.2.1** — Major dependency bumps (Next 16, React 19, zod 4, uuid 14,
  @vercel/kv 3, TypeScript 6).
- **1.2.0** — Atomic updates, self-cleaning fact index.
- **1.1.0** — `delete_memory` tool, ranked (BM25-style) search, admin UI.
