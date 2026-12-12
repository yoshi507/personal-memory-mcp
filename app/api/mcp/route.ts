import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { isAuthorized } from "@/lib/auth";
import {
  getCurrentFacts,
  searchFacts,
  addFact,
  updateFact,
  deleteFact,
} from "@/lib/memory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function createServer() {
  const server = new McpServer({
    name: "personal-memory",
    version: "1.1.0",
  });

  // 1. get_profile
  server.tool(
    "get_profile",
    "Return all current (non-superseded) memory facts, newest fact_date first.",
    {},
    async () => {
      const facts = await getCurrentFacts();
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(facts, null, 2),
          },
        ],
      };
    }
  );

  // 2. search_memory
  server.tool(
    "search_memory",
    "Search current memory facts by free-text query (case-insensitive).",
    {
      query: z.string().describe("Text to search for inside fact content"),
    },
    async ({ query }) => {
      const results = await searchFacts(query);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(results, null, 2),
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

  // 5. delete_memory (new in 1.1.0; the four tools above are unchanged)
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
