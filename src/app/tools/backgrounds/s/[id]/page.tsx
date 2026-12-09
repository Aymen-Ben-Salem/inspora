import type { Metadata } from "next";
import { headers } from "next/headers";
import { isClerkConfigured } from "@/auth/config";
import { SiteNavbar } from "@/components/site-navbar";
import { BackgroundsEditor } from "@/components/tools/backgrounds/backgrounds-editor";
import { ToolsAccountProvider } from "@/components/tools/tools-account";
import styles from "@/components/tools/tools.module.css";
import { loadWorks } from "@/features/tools/credits/catalog";
import { BACKGROUNDS_FORMAT } from "@/features/tools/backgrounds/format";
import { CREDITED_POSTS } from "@/features/tools/backgrounds/presets/credited";
import { SHARE_HEADER } from "@/features/tools/shares/header";
import { SHARE_IMAGE } from "@/features/tools/shares/limits";
import { shareFromHeader } from "@/features/tools/shares/request";
import { getR2PublicUrl } from "@/storage/r2";

// A short link: the editor, opened on the link's design, and the tags X, WhatsApp and Slack read for its preview
// (the picture and title the tool made for it). The proxy looked the link up before this renders (src/proxy.ts): an
// address no link can have is a 404 there, an outage a 503; an unknown or taken-down link opens the editor with a
// message. Like every tools page, it's never indexed.

const DESCRIPTION = "A looping background made with Inspora’s Moving Backgrounds. Open it to make it yours.";

async function requestedShare() {
  return shareFromHeader((await headers()).get(SHARE_HEADER), "backgrounds", BACKGROUNDS_FORMAT);
}

export async function generateMetadata(): Promise<Metadata> {
  const share = await requestedShare();
  const robots = { index: false, follow: false };
  if (!share) return { title: "Moving Backgrounds — Preview", description: DESCRIPTION, robots };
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

export default async function BackgroundsSharePage() {
  const [share, works] = await Promise.all([requestedShare(), loadWorks(CREDITED_POSTS)]);
  return (
    <div className={styles.page}>
      <SiteNavbar page="tools" />
      <ToolsAccountProvider clerk={isClerkConfigured()}>
        <BackgroundsEditor works={works} share={share ? { id: share.id, code: share.code } : "missing"} />
      </ToolsAccountProvider>
    </div>
  );
}
