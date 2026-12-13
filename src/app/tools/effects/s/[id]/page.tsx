import type { Metadata } from "next";
import { headers } from "next/headers";
import { cache } from "react";
import { isClerkConfigured } from "@/auth/config";
import { SiteNavbar } from "@/components/site-navbar";
import { EffectsEditor } from "@/components/tools/effects/effects-editor";
import { ToolsAccountProvider } from "@/components/tools/tools-account";
import styles from "@/components/tools/tools.module.css";
import { POOL_POSTS } from "@/features/tools/color/palette-pool";
import { loadWorks } from "@/features/tools/credits/catalog";
import { EFFECTS_FORMAT } from "@/features/tools/effects/format";
import { PRESET_POSTS } from "@/features/tools/effects/presets";
import { SHARE_HEADER } from "@/features/tools/shares/header";
import { SHARE_IMAGE } from "@/features/tools/shares/limits";
import { lookUpShareNow } from "@/features/tools/shares/lookup";
import { shareFromRequest } from "@/features/tools/shares/request";
import { getR2PublicUrl } from "@/storage/r2";

// A short link: the editor, opened on the link's design, and the tags X, WhatsApp and Slack read for its preview (the
// picture and title the tool made for it; a design made on someone's own picture shows on a library picture). The
// proxy looked the link up before this renders (src/proxy.ts): an address no link can have is a 404 there, an outage
// a 503; an unknown or taken-down link opens the editor with a message. The design's text blocks are the person's
// words: they reach the page only as the editor's text, never in its title or tags. Like every tools page, it's
// never indexed.

const DESCRIPTION = "A picture made with Inspora’s Image Effects. Open it to make it yours.";

/** The link the proxy passed on, looked up once a request: the metadata and the page share the lookup. */
const lookUpShare = cache((header: string | null) => shareFromRequest(header, "effects", EFFECTS_FORMAT, lookUpShareNow));

async function requestedShare() {
  return lookUpShare((await headers()).get(SHARE_HEADER));
}

export async function generateMetadata(): Promise<Metadata> {
  const share = await requestedShare();
  const robots = { index: false, follow: false };
  if (!share) return { title: "Image Effects — Preview", description: DESCRIPTION, robots };
  const image = { url: getR2PublicUrl(share.previewKey), ...SHARE_IMAGE, type: "image/jpeg", alt: share.title };
  return {
    title: share.title,
    description: DESCRIPTION,
    robots,
    // No og:url: the address asked for is the link (and the same on Preview and the launched site).
    openGraph: { type: "website", siteName: "Inspora", title: share.title, description: DESCRIPTION, images: [image] },
    twitter: { card: "summary_large_image", title: share.title, description: DESCRIPTION, images: [image] },
  };
}

export default async function EffectsSharePage() {
  const [share, works] = await Promise.all([requestedShare(), loadWorks([...new Set([...PRESET_POSTS, ...POOL_POSTS])])]);
  return (
    <div className={styles.page}>
      <SiteNavbar page="tools" />
      <ToolsAccountProvider clerk={isClerkConfigured()}>
        <EffectsEditor works={works} media={process.env.R2_PUBLIC_BASE_URL ?? ""} share={share ? { id: share.id, code: share.code } : "missing"} />
      </ToolsAccountProvider>
    </div>
  );
}
