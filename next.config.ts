import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    // The calendars moved under Social: old links, bookmarks and Telegram messages keep working.
    return ["robotti", "scrittore"].flatMap((channel) => [
      { source: `/${channel}`, destination: `/social/${channel}`, permanent: true },
      { source: `/${channel}/:path*`, destination: `/social/${channel}/:path*`, permanent: true },
    ]);
  },
  async headers() {
    return [
      {
        // The OAuth consent page must never be framed (clickjacking).
        source: "/oauth/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
};

export default nextConfig;
