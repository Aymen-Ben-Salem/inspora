import type { Metadata } from "next";
import { SiteNavbar } from "@/components/site-navbar";
import { BackgroundsMockup } from "@/components/tools/backgrounds/backgrounds-mockup";
import styles from "@/components/tools/tools.module.css";
import { loadOriginals } from "@/features/tools/backgrounds/originals";

export const metadata: Metadata = {
  title: "Moving Backgrounds — Preview",
  description: "Make a looping background for a hero, card or wallpaper.",
};

// Ticket 01: a clickable mockup to agree the layout. The stage is a stand-in shader, not the renderer;
// "View original" plays the catalog media of the work a preset was made after.
export default async function BackgroundsPage() {
  const originals = await loadOriginals();
  return (
    <div className={styles.page}>
      <SiteNavbar page="tools" />
      <BackgroundsMockup originals={originals} />
    </div>
  );
}
