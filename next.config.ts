import type { NextConfig } from "next";
import path from "node:path";

// The checked-in OFL-licensed mirror keeps next/font/google builds reproducible offline.
// An explicit environment value may point to another Next font response map.
process.env.NEXT_FONT_GOOGLE_MOCKED_RESPONSES ??= path.join(process.cwd(), "scripts/next-font-responses.cjs");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  serverExternalPackages: ["pg"],
  async headers() {
    const privateHeaders = [{ key: "Cache-Control", value: "private, no-store" }, { key: "Referrer-Policy", value: "no-referrer" }];
    return [
      { source: "/", headers: privateHeaders },
      { source: "/e/:path*", headers: privateHeaders },
      { source: "/ops/:path*", headers: privateHeaders },
      { source: "/demo/:path*", headers: privateHeaders },
      { source: "/v1/:path*", headers: privateHeaders },
      { source: "/media/:path*", headers: privateHeaders },
      { source: "/offline.html", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
    ];
  },
  experimental: {
    serverActions: { bodySizeLimit: "2mb" },
  },
};

export default nextConfig;
