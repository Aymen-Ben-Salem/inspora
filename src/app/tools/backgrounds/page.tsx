import type { Metadata } from "next";
import { SiteNavbar } from "@/components/site-navbar";
import { BackgroundsMockup } from "@/components/tools/backgrounds/backgrounds-mockup";
import styles from "@/components/tools/tools.module.css";

export const metadata: Metadata = {
  title: "Moving Backgrounds — Preview",
  description: "Make a looping background for a hero, card or wallpaper.",
};

// Ticket 01: a clickable mockup to agree the layout. The stage is a stand-in, not the renderer.
export default function BackgroundsPage() {
  return (
    <div className={styles.page}>
      <SiteNavbar page="tools" />
      <BackgroundsMockup />
    </div>
  );
}
