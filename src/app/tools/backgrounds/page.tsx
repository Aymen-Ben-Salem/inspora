import type { Metadata } from "next";
import { SiteNavbar } from "@/components/site-navbar";
import { BackgroundsEditor } from "@/components/tools/backgrounds/backgrounds-editor";
import styles from "@/components/tools/tools.module.css";
import { loadWorks } from "@/features/tools/backgrounds/presets/catalog";

export const metadata: Metadata = {
  title: "Moving Backgrounds — Preview",
  description: "Make a looping background for a hero, card or wallpaper.",
};

// The editor (ticket 06) on the real renderer. The works the tool credits are read from the catalog here, on the
// server: a work that isn't public hides its presets and palette, and "View original" plays the catalog's own media.
export default async function BackgroundsPage() {
  const works = await loadWorks();
  return (
    <div className={styles.page}>
      <SiteNavbar page="tools" />
      <BackgroundsEditor works={works} />
    </div>
  );
}
