import type { NextConfig } from "next";

// The browser only ever talks to this origin ("/api/..."). In development Next forwards those calls to the API
// (so no CORS is needed); in production Nginx does the same job before the request reaches Next.
const API_PROXY_TARGET = (process.env.API_PROXY_TARGET ?? "http://localhost:4000").replace(/\/$/, "");

const config: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  compress: false, // compression buffers server-sent events
  // The dev proxy cuts a request after 30 seconds without a finished response by default. A local model can think
  // for longer than that before its first word, so allow as long as the API does (AI_TIMEOUT_MS, 300 s).
  experimental: { proxyTimeout: 330_000, agentUpgrade: false },
  agentRules: false,
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_PROXY_TARGET}/:path*` }];
  },
};
export default config;
