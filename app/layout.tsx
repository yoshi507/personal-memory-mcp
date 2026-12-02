import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Personal Memory MCP",
  description: "Personal memory server for AI agents via Model Context Protocol",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: "2rem" }}>
        {children}
      </body>
    </html>
  );
}
