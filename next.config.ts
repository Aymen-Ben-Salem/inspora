import type { NextConfig } from "next";
import proRehearsal from "./config/inspora-pro-rehearsal.json";

function hostnameFromUrl(value?: string) {
  if (!value) return undefined;
  try {
    return new URL(value).hostname;
  } catch {
    return undefined;
  }
}

const remoteImageHostnames = [
  "images.unsplash.com",
  process.env.MEDIA_HOSTNAME,
  hostnameFromUrl(process.env.R2_PUBLIC_BASE_URL),
].filter((hostname): hostname is string => Boolean(hostname));

// The tools refuse to be framed by other sites (the site itself may frame them).
const refuseFraming = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
];

const nextConfig: NextConfig = {
  // Keep local fixture artifacts separate; hosted Preview uses Vercel's standard output.
  ...(process.env.RELEASE_REHEARSAL_TARGET === "pro-fixture" && process.env.VERCEL !== "1" ? { distDir: ".scratch/inspora-pro-verification-20261117/next" } : {}),
  cacheComponents: true,
  // Sharp 0.35 loads native addons and libvips from separate optional packages.
  // Keep both in server bundles even when the tracer misses their runtime paths.
  outputFileTracingIncludes: {
    "/*": ["./node_modules/sharp/**/*", "./node_modules/@img/sharp-*/**/*"],
  },
  experimental: {
    // Reuse completed pages on repeat link navigation within this browser tab.
    // Saves/profile edits already call router.refresh() to invalidate this cache.
    staleTimes: { dynamic: 300 },
  },
  async headers() {
    return [
      // Only the site itself may show its pages in a frame (against clickjacking). This rule comes first
      // because a later rule that sets the same header wins: the MCP pages below refuse every frame.
      // A header a route sends itself wins over both.
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        ],
      },
      {
        source: "/connect/mcp/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Content-Security-Policy", value: `frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://inspora-mcp-pilot.aymenbensalem-3lsi.workers.dev https://mcp.inspora.design${process.env.RELEASE_REHEARSAL_TARGET === "pro-fixture" && process.env.VERCEL_ENV === "preview" ? ` ${proRehearsal.mcpOrigin}` : ""}` },
        ],
      },
      // `/tools` itself and every page under it
      { source: "/tools/:path*", headers: refuseFraming },
      {
        source: "/sponsor/dashboard/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/sponsor/start/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/sponsor/access/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/sponsor/verify/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/sponsor/security/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/admin/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
        ],
      },
      {
        source: "/sign-in/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
        ],
      },
      {
        source: "/sign-up/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
        ],
      },
      {
        source: "/api/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
        ],
      },
      {
        source: "/brand/inspora-icon-v1.svg",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
  images: {
    minimumCacheTTL: 60 * 60 * 24 * 31,
    remotePatterns: [
      ...remoteImageHostnames.map((hostname) => ({
        protocol: "https" as const,
        hostname,
      })),
      { protocol: "https", hostname: "**" },
      { protocol: "http", hostname: "**" },
    ],
  },
  typedRoutes: true,
};

export default nextConfig;
