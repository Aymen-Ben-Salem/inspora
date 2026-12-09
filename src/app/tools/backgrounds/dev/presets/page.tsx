import type { Metadata } from "next";
import { SiteNavbar } from "@/components/site-navbar";
import { PresetsSheet } from "@/components/tools/backgrounds/presets-sheet";
import styles from "@/components/tools/tools.module.css";
import { loadWorks } from "@/features/tools/credits/catalog";
import { CREDITED_POSTS } from "@/features/tools/backgrounds/presets/credited";

export const metadata: Metadata = {
  title: "Presets contact sheet — Preview",
  description: "The Moving Backgrounds presets beside the works they were made after.",
};

export default async function PresetsSheetPage() {
  const works = await loadWorks(CREDITED_POSTS);
  return (
    <div className={styles.indexPage}>
      <SiteNavbar page="tools" />
      <PresetsSheet works={works} />
    </div>
  );
}
