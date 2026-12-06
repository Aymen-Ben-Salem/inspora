import { createHash } from "node:crypto";
import { anyone, canUseTool } from "@/features/tools/access";

// The embed page (/tools/backgrounds/embed#<code>, ?still, ?dpr=1): one live background, full screen, for an
// <iframe> on any site. A route handler rather than a page, so nothing of the site's layout comes with it: no
// navigation, no inline script. Its player is a file of the site's own (public/tools/backgrounds/scripts/embed.js,
// bundled from the editor's modules), so its policy allows scripts from the site only, styles by hash, and
// framing from anywhere; every other tools page refuses framing (next.config.ts). Without WebGL2 it shows the
// design's CSS still.

const STYLE =
  "html,body{margin:0;height:100%;overflow:hidden}html{background:#f2f2f2}canvas{position:fixed;inset:0;display:block;width:100%;height:100%}";

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Moving background</title>
<style>${STYLE}</style>
<script src="/tools/backgrounds/scripts/embed.js" defer></script>
</head>
<body><canvas aria-hidden="true"></canvas></body>
</html>
`;

/** The embed page's policy: its own script and font, its one style block, and any site may frame it. */
const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  `style-src 'sha256-${createHash("sha256").update(STYLE).digest("base64")}'`,
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors *",
].join("; ");

export function GET() {
  if (!canUseTool(anyone, "backgrounds")) {
    return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  return new Response(PAGE, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": POLICY,
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "public, max-age=300",
    },
  });
}
