import type { Metadata } from "next";
import { isClerkConfigured } from "@/auth/config";
import { SiteNavbar } from "@/components/site-navbar";
import { EffectsEditor } from "@/components/tools/effects/effects-editor";
import { ToolsAccountProvider } from "@/components/tools/tools-account";
import styles from "@/components/tools/tools.module.css";
import { ARCHIVE_PALETTES } from "@/features/tools/backgrounds/color/archive-palettes";
import { loadWorks } from "@/features/tools/backgrounds/presets/catalog";
import { PRESET_POSTS } from "@/features/tools/effects/presets";

export const metadata: Metadata = {
  title: "Image Effects — Preview",
  description: "Print, pixel, glass and material looks for your pictures.",
};

// The clickable mockup of Image Effects (ticket 01): the real layout and controls, a stand-in renderer. The works its
// presets and palettes credit are read from the catalog here; one that isn't public hides what is made after it.
// Library pictures come from the site's media storage, as the tool will serve them.
export default async function EffectsPage() {
  const works = await loadWorks([...new Set([...PRESET_POSTS, ...ARCHIVE_PALETTES.map((p) => p.post)])]);
  return (
    <div className={styles.page}>
      <SiteNavbar page="tools" />
      <ToolsAccountProvider clerk={isClerkConfigured()}>
        <EffectsEditor works={works} media={process.env.R2_PUBLIC_BASE_URL ?? ""} />
      </ToolsAccountProvider>
    </div>
  );
}
