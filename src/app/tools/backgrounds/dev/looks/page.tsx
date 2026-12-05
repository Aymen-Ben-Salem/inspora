import type { Metadata } from "next";
import { SiteNavbar } from "@/components/site-navbar";
import { LooksSheet } from "@/components/tools/backgrounds/looks-sheet";
import styles from "@/components/tools/tools.module.css";

export const metadata: Metadata = {
  title: "Looks contact sheet — Preview",
  description: "The 27 Moving Backgrounds looks, drawn by the renderer.",
};

export default function LooksSheetPage() {
  return (
    <div className={styles.indexPage}>
      <SiteNavbar page="tools" />
      <LooksSheet />
    </div>
  );
}
