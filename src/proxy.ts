import { clerkMiddleware } from "@clerk/nextjs/server";
import type { NextFetchEvent, NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { getClerkAuthorizedParties, isClerkConfigured } from "@/auth/config";
import { anyone, canOpenToolsPath } from "@/features/tools/access";
import { type ToolSlug, isToolSlug } from "@/features/tools/list";
import { SHARE_HEADER, shareHeader } from "@/features/tools/shares/header";

const authorizedParties = getClerkAuthorizedParties();
const withClerk = clerkMiddleware(
  authorizedParties.length > 0 ? { authorizedParties } : undefined,
);

const SHARE_ROUTE = /^\/tools\/([a-z]+)\/s\/([^/]+)$/;
const SHARE_UNAVAILABLE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Briefly unavailable — Inspora</title></head><body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:20vh auto;padding:0 24px;color:#262626"><h1 style="font-size:20px;font-weight:600">This link is briefly unavailable</h1><p>Inspora couldn’t open this design just now. Try the link again in a moment.</p></body></html>`;

/**
 * A short link (/tools/<tool>/s/<id>): GET and HEAD only. It is looked up here, before anything renders, so an
 * address no link can have is the site's 404, an outage is a 503 that nothing caches, and the page gets what was
 * found in a request header. Unknown and taken-down links open the editor (the page says so).
 */
async function answerShareLink(request: NextRequest, tool: ToolSlug, segment: string) {
  const noindex = { "X-Robots-Tag": "noindex" };
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new NextResponse(null, { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store", ...noindex } });
  }
  let found;
  try {
    const { lookUpShareNow } = await import("@/features/tools/shares/lookup");
    found = await lookUpShareNow(tool, segment);
  } catch (error) {
    console.error("A short link couldn't be looked up.", error);
    return new NextResponse(request.method === "HEAD" ? null : SHARE_UNAVAILABLE, {
      status: 503,
      headers: { "Cache-Control": "no-store", "Retry-After": "30", "Content-Type": "text/html; charset=utf-8", ...noindex },
    });
  }
  if (found.kind === "not-found") return NextResponse.rewrite(new URL("/_tools-not-served", request.url));
  const headers = new Headers(request.headers);
  headers.set(SHARE_HEADER, shareHeader(found));
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("X-Robots-Tag", "noindex");
  return response;
}

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  // This dedicated Preview alias serves only the authenticated catalog feed.
  // Its deployment-protection exception must never open other website routes.
  if (request.nextUrl.hostname === "inspora-catalog-preview.vercel.app") {
    if (request.nextUrl.pathname !== "/api/inspora/catalog" || request.method !== "GET" || request.nextUrl.search) {
      return new NextResponse(null, { status: 404, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
    }
    return NextResponse.next();
  }
  const { pathname } = request.nextUrl;
  if (pathname === "/tools" || pathname.startsWith("/tools/")) {
    // A tools URL this site doesn't serve gets the site's 404 page before anything renders (see access.ts).
    if (!canOpenToolsPath(anyone, pathname)) return NextResponse.rewrite(new URL("/_tools-not-served", request.url));
    const action = request.headers.has("next-action");
    const share = SHARE_ROUTE.exec(pathname);
    // answerShareLink sets the share header itself, over any the request brought
    if (share && isToolSlug(share[1]) && !action) return answerShareLink(request, share[1], share[2]);
    // Only the proxy sets the share header: one a browser sent never reaches a page. Tools pages don't read the
    // session, so they pass on without it; only their Server Actions need Clerk, which hands the page the request's
    // headers as they are, so an action that brings one is refused (no browser of ours sends it).
    const sent = request.headers.has(SHARE_HEADER);
    if (!action) {
      if (!sent) return NextResponse.next();
      const headers = new Headers(request.headers);
      headers.delete(SHARE_HEADER);
      return NextResponse.next({ request: { headers } });
    }
    if (sent) return new NextResponse(null, { status: 400, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  }
  if (!isClerkConfigured()) return NextResponse.next();

  return withClerk(request, event);
}

export const config = {
  matcher: [
    { source: "/:path*", has: [{ type: "host", value: "inspora-catalog-preview.vercel.app" }] },
    // Server Actions post back to the page that opened them. Run Clerk only for
    // those action requests so submission actions work from cacheable public pages.
    {
      source: "/:path*",
      has: [{ type: "header", key: "next-action" }],
    },
    // Creator pages read the session for their claim/manage action, including
    // signed-out visits. Other public archives stay outside Clerk for cacheability.
    "/creators/:path*",
    // Preview-only tools: the gate above, without Clerk.
    "/tools/:path*",
    "/admin/:path*",
    "/admin-access-denied",
    "/sign-in/:path*",
    "/sign-up/:path*",
    "/saved/:path*",
    "/api/saved-posts/:path*",
    "/profile/:path*",
    "/api/profile/:path*",
    "/api/submissions/:path*",
    "/sponsor/start/:path*",
    "/sponsor/checkout/:path*",
    "/sponsor/access/:path*",
    "/sponsor/verify/:path*",
    "/sponsor/security/:path*",
    "/sponsor/dashboard/:path*",
    "/sponsor/campaigns/:path*",
    "/api/admin/sponsorship/:path*",
    "/api/admin/media",
    "/api/admin/editorial",
    "/api/inspora/mcp/:path*",
    "/connect/mcp/:path*",
    "/api/sponsorship/:path*",
    "/api/analytics/:path*",
    "/api/account/capabilities",
    "/account/pro/:path*",
    "/api/account/pro/:path*",
    // Preserve Clerk's frontend API and session-handshake route.
    "/__clerk/:path*",
  ],
};
