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
        // The app is never embedded in another site (clickjacking: the OAuth
        // consent page above all), nor are its
        // URLs, which may carry ids and searches, sent to external links.
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        // Not on /api/attachments, which sends its own stricter policy.
        source: "/((?!api/).*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
