import type { Metadata } from "next";
import { isClerkConfigured } from "@/auth/config";
import { SiteNavbar } from "@/components/site-navbar";
import { BackgroundsEditor } from "@/components/tools/backgrounds/backgrounds-editor";
import { ToolsAccountProvider } from "@/components/tools/tools-account";
import styles from "@/components/tools/tools.module.css";
import { loadWorks } from "@/features/tools/credits/catalog";
import { CREDITED_POSTS } from "@/features/tools/backgrounds/presets/credited";

export const metadata: Metadata = {
  title: "Moving Backgrounds — Preview",
  description: "Make a looping background for a hero, card or wallpaper.",
};

// The editor (ticket 06) on the real renderer. The works the tool credits are read from the catalog here, on the
// server: a work that isn't public hides its presets and palette, and "View original" plays the catalog's own media.
// The page is the same for everyone; the account (saved designs, short links) is known in the browser.
export default async function BackgroundsPage() {
  const works = await loadWorks(CREDITED_POSTS);
  return (
    <div className={styles.page}>
      <SiteNavbar page="tools" />
      <ToolsAccountProvider clerk={isClerkConfigured()}>
        <BackgroundsEditor works={works} />
      </ToolsAccountProvider>
    </div>
  );
}
