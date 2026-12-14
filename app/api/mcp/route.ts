import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { isAuthorized } from "@/lib/auth";
import {
  getCurrentFacts,
  searchFacts,
  getProfilePage,
  searchFactsPage,
  addFact,
  updateFact,
  deleteFact,
} from "@/lib/memory";
import {
  isPaginated,
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  type Page,
} from "@/lib/pagination";
import type { Fact } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function createServer() {
  const server = new McpServer({
    name: "personal-memory",
    version: "1.3.0",
  });

  // Shared optional pagination params (new in 1.3.0). Values are clamped
  // server-side (limit 1..100, offset >= 0) rather than rejected, and the
  // response reports the effective limit/offset actually used.
  const paginationParams = {
    limit: z
      .number()
      .optional()
      .describe(
        `Optional page size. Default ${DEFAULT_PAGE_LIMIT} when paging, clamped to 1..${MAX_PAGE_LIMIT}. ` +
          "Supply limit and/or offset to get one page plus total/has_more/next_offset metadata; " +
          "omit both to get everything in one response (original behaviour)."
      ),
    offset: z
      .number()
      .optional()
      .describe(
        "Optional number of items to skip (default 0, clamped to >= 0). " +
          "To page through everything: start at offset 0, then repeat with " +
          "offset = next_offset from the previous response while has_more is true."
      ),
  };

  // Page envelope: items under a tool-specific key, plus paging metadata.
  const pageEnvelope = (key: "facts" | "results", page: Page<Fact>) => ({
    [key]: page.items,
    total: page.total,
    returned: page.returned,
    offset: page.offset,
    limit: page.limit,
    has_more: page.has_more,
    next_offset: page.next_offset,
  });

  // 1. get_profile
  server.tool(
    "get_profile",
    "Return current (non-superseded) memory facts, newest fact_date first. " +
      "With no arguments returns all facts as a JSON array (original behaviour). " +
      "Pass limit and/or offset to page through the profile instead — the response " +
      "is then {facts, total, returned, offset, limit, has_more, next_offset}; " +
      "keep calling with offset=next_offset while has_more is true. Use paging " +
      "if a full-profile response would be truncated by your client.",
    paginationParams,
    async ({ limit, offset }) => {
      const payload = isPaginated({ limit, offset })
        ? pageEnvelope("facts", await getProfilePage({ limit, offset }))
        : await getCurrentFacts();
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    }
  );

  // 2. search_memory
  server.tool(
    "search_memory",
    "Search current memory facts by free-text query (case-insensitive, ranked by relevance). " +
      "With only a query, returns all matches as a JSON array (original behaviour). " +
      "Pass limit and/or offset to page through matches instead — the response is then " +
      "{results, total, returned, offset, limit, has_more, next_offset}; keep calling " +
      "with offset=next_offset while has_more is true.",
    {
      query: z.string().describe("Text to search for inside fact content"),
      ...paginationParams,
    },
    async ({ query, limit, offset }) => {
      const payload = isPaginated({ limit, offset })
        ? pageEnvelope("results", await searchFactsPage(query, { limit, offset }))
        : await searchFacts(query);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    }
  );

  // 3. add_memory
  server.tool(
    "add_memory",
    "Create a new memory fact. Does not overwrite anything.",
    {
      fact: z.string().min(1).describe("The fact / memory text"),
      source: z
        .string()
        .min(1)
        .describe('Where this came from, e.g. "chat with Claude"'),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .describe("Fact date in YYYY-MM-DD format"),
    },
    async ({ fact, source, date }) => {
      const created = await addFact(fact, source, date);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(created, null, 2),
          },
        ],
      };
    }
  );

  // 4. update_memory
  server.tool(
    "update_memory",
    "Update an existing fact. Creates a new fact and marks the old one as superseded (history is kept).",
    {
      id: z.string().uuid().describe("ID of the fact to supersede"),
      new_fact: z.string().min(1).describe("The corrected / new fact text"),
      source: z
        .string()
        .min(1)
        .describe('Where this update came from, e.g. "chat with Claude"'),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .describe("Fact date in YYYY-MM-DD format"),
    },
    async ({ id, new_fact, source, date }) => {
      try {
        const { old, neu } = await updateFact(id, new_fact, source, date);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ superseded: old, current: neu }, null, 2),
            },
          ],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Update failed";
        return {
          content: [{ type: "text" as const, text: `Error: ${message}` }],
          isError: true,
        };
      }
    }
  );

  // 5. delete_memory (new in 1.1.0)
  server.tool(
    "delete_memory",
    "Permanently delete a memory fact by ID. Unlike update_memory this keeps no history and cannot be undone — only use it when a fact should be gone entirely, not merely corrected.",
    {
      id: z.string().uuid().describe("ID of the fact to delete permanently"),
    },
    async ({ id }) => {
      try {
        const deleted = await deleteFact(id);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ deleted: true, fact: deleted }, null, 2),
            },
          ],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Delete failed";
        return {
          content: [{ type: "text" as const, text: `Error: ${message}` }],
          isError: true,
        };
      }
    }
  );

  return server;
}

async function handleRequest(request: Request): Promise<Response> {
  // Auth first – never proceed without a valid token
  if (!isAuthorized(request)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "WWW-Authenticate": 'Bearer realm="Personal Memory MCP"',
      },
    });
  }

  // Stateless Streamable HTTP – one fresh server + transport per request.
  // The web-standard transport takes a Web Request and returns a Web Response.
  const server = createServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // fully stateless
    enableJsonResponse: true,      // simple JSON responses work great on Vercel
  });

  await server.connect(transport);

  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close().catch(() => {});
  }
}

export { handleRequest as GET, handleRequest as POST, handleRequest as DELETE };
