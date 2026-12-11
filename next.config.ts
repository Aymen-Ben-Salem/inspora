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

const nextConfig: NextConfig = {
  // Keep local fixture artifacts separate; hosted Preview uses Vercel's standard output.
  ...(process.env.RELEASE_REHEARSAL_TARGET === "pro-fixture" && process.env.VERCEL !== "1" ? { distDir: ".scratch/inspora-pro-verification-20261117/next" } : {}),
  cacheComponents: true,
  // Next 16.5 asks for an explicit choice. false keeps the prefetching we had on 16.2 (unset means the same);
  // turning Partial Prefetching on is a behaviour change of its own, not part of a version upgrade.
  partialPrefetching: false,
  // Since Next 16.5 `next dev` writes its own instruction blocks into AGENTS.md on every start. AGENTS.md is
  // ours to write, so both writers are off: this one (the bundled-docs note) and experimental.agentUpgrade below.
  agentRules: false,
  // Sharp 0.35 loads native addons and libvips from separate optional packages.
  // Keep both in server bundles even when the tracer misses their runtime paths.
  outputFileTracingIncludes: {
    "/*": ["./node_modules/sharp/**/*", "./node_modules/@img/sharp-*/**/*"],
  },
  turbopack: {
    ignoreIssue: [
      // @ffmpeg/ffmpeg 0.12.15 has `new Worker(new URL(classWorkerURL, import.meta.url))` for a caller-supplied
      // worker. Since Next 16.5 Turbopack fails the build on that unresolvable request. We never pass
      // classWorkerURL (src/features/admin/gif-conversion.ts), so only the static ./worker.js branch runs, and it
      // still resolves and bundles.
      { path: "**/node_modules/@ffmpeg/ffmpeg/dist/esm/classes.js", title: /^Module not found/ },
    ],
  },
  experimental: {
    // Reuse completed pages on repeat link navigation within this browser tab.
    // Saves/profile edits already call router.refresh() to invalidate this cache.
    staleTimes: { dynamic: 300 },
    // No upgrade prompts in `next dev` and `next build`, and no upgrade block in AGENTS.md: an agent or a stray
    // key press could otherwise start `next upgrade` mid-task. Packages change on Preview, on purpose, with checks.
    agentUpgrade: false,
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
