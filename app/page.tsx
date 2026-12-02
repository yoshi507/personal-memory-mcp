export default function Home() {
  return (
    <main>
      <h1>Personal Memory MCP Server</h1>
      <p>
        This is a private memory store for AI agents.
        Connect your MCP client to the endpoint below using a Bearer token.
      </p>
      <pre
        style={{
          background: "#f4f4f5",
          padding: "1rem",
          borderRadius: 8,
          overflowX: "auto",
        }}
      >
        {`POST /api/mcp
Authorization: Bearer <your-MEMORY_TOKEN>`}
      </pre>
      <p>
        See the README for deployment steps and how to add this server to
        Composio / Claude / Cursor.
      </p>
    </main>
  );
}
