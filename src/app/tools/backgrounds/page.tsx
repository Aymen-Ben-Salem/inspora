import type { Metadata } from "next";
import { SiteNavbar } from "@/components/site-navbar";
import { BackgroundsMockup } from "@/components/tools/backgrounds/backgrounds-mockup";
import styles from "@/components/tools/tools.module.css";
import { loadWorks } from "@/features/tools/backgrounds/presets/catalog";

export const metadata: Metadata = {
  title: "Moving Backgrounds — Preview",
  description: "Make a looping background for a hero, card or wallpaper.",
};

// The editor mockup (ticket 01) with the real presets, colours and credits (ticket 05); the stage is still a
// stand-in shader until ticket 06. The works the tool credits are read from the catalog here, on the server: a
// work that isn't public hides its presets and palette, and "View original" plays the catalog's own media.
export default async function BackgroundsPage() {
  const works = await loadWorks();
  return (
    <div className={styles.page}>
      <SiteNavbar page="tools" />
      <BackgroundsMockup works={works} />
    </div>
  );
}
