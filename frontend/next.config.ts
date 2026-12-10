import type { NextConfig } from "next";

const backendProxy =
  process.env.BACKEND_PROXY_URL || "http://127.0.0.1:8001";

// Optional mount prefix (for example "/interview" behind a path router).
const basePath = process.env.NEXT_BASE_PATH || "";

const nextConfig: NextConfig = {
  basePath,
  devIndicators: false,
  experimental: {
    proxyClientMaxBodySize: "50mb",
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backendProxy}/api/:path*` }];
  },
};

export default nextConfig;
