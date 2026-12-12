import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Node.js runtime is forced in the route for crypto + @vercel/kv
  async headers() {
    // The admin UI/API handle private facts: never cache, never frame,
    // never leak the URL via Referer, keep search engines out.
    const adminHeaders = [
      { key: "Cache-Control", value: "no-store" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
    ];
    return [
      { source: "/admin", headers: adminHeaders },
      { source: "/api/admin/:path*", headers: adminHeaders },
    ];
  },
};

export default nextConfig;
