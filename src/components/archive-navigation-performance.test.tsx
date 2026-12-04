import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Logo } from "@/domain/logo";
import type { Website } from "@/domain/website";
import type { PostCardData } from "@/domain/post";

const links = vi.hoisted(() => [] as Array<{ href: string; prefetch?: boolean }>);
vi.mock("next/link", () => ({ default: ({ href, prefetch, children, ...props }: { href: string; prefetch?: boolean; children: React.ReactNode }) => {
  links.push({ href, prefetch });
  return <a href={href} {...props}>{children}</a>;
} }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), usePathname: () => "/", useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }));
vi.mock("./auth/public-auth-controls", () => ({ PublicAuthControls: () => null }));

import { SiteNavbar } from "./site-navbar";
import { SiteNavbarClient } from "./site-navbar-client";
import { MobileNavigationOverlay } from "./mobile-navigation-overlay";
import { LogoArchive } from "./logos/logo-archive";
import { WebsiteArchive } from "./websites/website-archive";
import { WebsiteCard } from "./websites/website-card";
import { PostCard } from "./post-card";
import { LogoCard } from "./logos/logo-card";
import { DetailIntro } from "./detail-sidebar-primitives";
import { PostTransitionProvider } from "./post-transition-provider";

beforeEach(() => { links.length = 0; });

it.each(["desktop", "mobile"])("shows the MCP page only when enabled in %s navigation", (mode) => {
  const render = (showMcp: boolean) => renderToStaticMarkup(mode === "desktop"
    ? <SiteNavbarClient page="mcp" desktopAuth={null} mobileAuth={null} showMcp={showMcp} />
    : <MobileNavigationOverlay closing={false} onClose={() => {}} onClosed={() => {}} onContact={() => {}} onAction={() => {}} activeHref="/mcp" auth={null} showMcp={showMcp} />);
  expect(render(false)).not.toContain('href="/mcp"');
  const enabled = render(true);
  expect(enabled).toContain('href="/mcp"');
  expect(enabled).toMatch(/MCP[\s\S]{0,220}>New<\/span>/);
});

it.each(["desktop", "mobile"])("shows the Tools section only when enabled in %s navigation", (mode) => {
  const render = (showTools: boolean) => renderToStaticMarkup(mode === "desktop"
    ? <SiteNavbarClient page="tools" desktopAuth={null} mobileAuth={null} showTools={showTools} />
    : <MobileNavigationOverlay closing={false} onClose={() => {}} onClosed={() => {}} onContact={() => {}} onAction={() => {}} activeHref="/tools" auth={null} showTools={showTools} />);
  expect(render(false)).not.toContain('href="/tools"');
  const enabled = render(true);
  expect(enabled).toContain('href="/tools"');
  expect(enabled).toMatch(/Tools[\s\S]{0,220}>New<\/span>/);
});

it.each([["production", false], ["preview", true]] as const)("has a Tools entry in the %s site's navigation: %s", (environment, shown) => {
  vi.stubEnv("VERCEL_ENV", environment);
  vi.stubEnv("DATA_ENVIRONMENT", environment);
  try {
    expect(renderToStaticMarkup(<SiteNavbar />).includes('href="/tools"')).toBe(shown);
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each(["desktop", "mobile"])("fully prefetches the public archive tabs in %s navigation", (mode) => {
  renderToStaticMarkup(mode === "desktop" ? <SiteNavbarClient page="design" desktopAuth={null} mobileAuth={null} /> :
    <MobileNavigationOverlay closing={false} onClose={() => {}} onClosed={() => {}} onContact={() => {}} onAction={() => {}} activeHref="/" auth={null} />);
  for (const href of ["/", "/logos", "/websites"]) {
    expect(links.find((link) => link.href === href && link.prefetch === true), href).toBeDefined();
  }
  expect(links.some((link) => link.href === "/saved" && link.prefetch === true)).toBe(false);
});

const logos: Logo[] = Array.from({ length: 6 }, (_, index) => ({
  id: `logo-${index}`, slug: `logo-${index}`, title: `Logo ${index}`, kind: "logo",
  creator: { id: "creator", name: "Creator", avatarUrl: "/avatar.svg" },
  description: "Logo", industry: "Design", colors: ["Blue"], styles: ["Minimal"], shape: "Wordmark",
  sourceUrl: "https://example.com", createdAt: "2026-10-14T00:00:00Z", publishedAt: "2026-10-14T00:00:00Z",
  media: { id: `media-${index}`, url: `/logo-${index}.webp`, alt: `Logo ${index}`, width: 640, height: 400 },
}));

it("prioritizes the first logo row and keeps later images lazy", () => {
  const html = renderToStaticMarkup(<LogoArchive logos={logos} />);
  const images = [...html.matchAll(/<img[^>]*alt="Logo (\d)"[^>]*>/g)];
  expect(images).toHaveLength(6);
  for (const [tag, index] of images) {
    expect(tag).toContain(Number(index) < 4 ? 'loading="eager"' : 'loading="lazy"');
    expect(tag).toContain(Number(index) < 4 ? 'fetchPriority="high"' : 'fetchPriority="auto"');
  }
});

const websites: Website[] = Array.from({ length: 5 }, (_, index) => ({
  id: `site-${index}`, slug: `site-${index}`, title: `Site ${index}`, tagline: "Website", description: "Website",
  creator: { id: "creator", name: "Creator", avatarUrl: "/avatar.svg" },
  categories: ["Design"], themes: ["Light"], colors: ["Blue"], technologies: [], sourceUrl: "https://example.com", isFeatured: false,
  createdAt: "2026-10-14T00:00:00Z", publishedAt: "2026-10-14T00:00:00Z",
  favicon: { id: `icon-${index}`, role: "favicon", url: `/icon-${index}.webp`, alt: "Icon", width: 64, height: 64 },
  recording: { id: `recording-${index}`, role: "recording", url: `/recording-${index}.mp4`, posterUrl: `/poster-${index}.webp`, alt: "Website", width: 1920, height: 1080,
    videoPreview: { url: `/preview-${index}.mp4`, storageKey: `websites/preview-${index}.mp4`, width: 960, height: 540, bytes: 1000, format: "mp4" } },
}));

it("preloads only the first website posters without eagerly downloading every video", () => {
  const html = renderToStaticMarkup(<WebsiteArchive websites={websites} view="latest" />);
  for (let index = 0; index < websites.length; index++) {
    expect(html.includes(`rel="preload" as="image" href="/poster-${index}.webp"`)).toBe(index < 4);
    expect(html.includes(`poster="/poster-${index}.webp"`)).toBe(index < 4);
  }
  expect(html).not.toContain('preload="auto"');
});

it("keeps existing website-card posters available before hydration for saved and creator feeds", () => {
  const html = renderToStaticMarkup(<WebsiteCard website={websites[0]} onSelect={() => {}} />);
  expect(html).toContain('poster="/poster-0.webp"');
});

it.each(["design", "logo", "detail"])("does not automatically preload creator profiles from %s links", (surface) => {
  const creator = { id: "creator", name: "Alex", username: "alex", avatarUrl: "/avatar.svg" };
  const post: PostCardData = {
    id: "post", slug: "work", title: "Work", createdAt: "2026-11-04T00:00:00Z", creator, mediaCount: 1,
    media: [{ id: "cover", type: "image", url: "/cover.webp", alt: "Work", width: 640, height: 400 }],
  };
  const html = renderToStaticMarkup(surface === "design" ? <PostTransitionProvider><PostCard post={post} /></PostTransitionProvider> :
    surface === "logo" ? <LogoCard logo={{ ...logos[0], creator }} onSelect={() => {}} /> :
      <DetailIntro postId="post" creator={creator} title="Work" description="Design" publishedAt={post.createdAt} />);
  expect(links.filter((link) => link.href === "/creators/alex")).toEqual([{ href: "/creators/alex", prefetch: false }]);
  expect(html).toContain('href="/creators/alex"');
  expect(html).toContain(surface === "detail" ? "detail-intro-creator focus-ring" : "focus-ring absolute bottom-[var(--archive-card-overlay-inset)]");
});
