import type { Metadata } from "next";
import { SiteNavbar } from "@/components/site-navbar";
import { EffectsSheet } from "@/components/tools/backgrounds/effects-sheet";
import styles from "@/components/tools/tools.module.css";

export const metadata: Metadata = {
  title: "Effects contact sheet — Preview",
  description: "The 29 Moving Backgrounds effects, drawn by the renderer.",
};

export default function EffectsSheetPage() {
  return (
    <div className={styles.indexPage}>
      <SiteNavbar page="tools" />
      <EffectsSheet />
    </div>
  );
}
