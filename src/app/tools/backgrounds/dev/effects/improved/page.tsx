import type { Metadata } from "next";
import { SiteNavbar } from "@/components/site-navbar";
import { EffectsSheet } from "@/components/tools/backgrounds/effects-sheet";
import styles from "@/components/tools/tools.module.css";

export const metadata: Metadata = {
  title: "Improved effects — Preview",
  description: "Improved versions of four Moving Backgrounds effects, to compare with the current ones.",
};

export default function ImprovedEffectsSheetPage() {
  return (
    <div className={styles.indexPage}>
      <SiteNavbar page="tools" />
      <EffectsSheet version="improved" />
    </div>
  );
}
