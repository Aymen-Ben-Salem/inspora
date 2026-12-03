import type { Metadata } from "next";
import type { Route } from "next";
import Link from "next/link";
import { SiteNavbar } from "@/components/site-navbar";
import { StandInBackground } from "@/components/tools/backgrounds/stage";
import { presetDesign } from "@/features/tools/backgrounds/mockup-state";
import styles from "@/components/tools/tools.module.css";

export const metadata: Metadata = {
  title: "Tools — Preview",
  description: "Design tools from Inspora.",
};

// Lists finished tools only. During the mockup (ticket 01) Moving Backgrounds is shown so the flow can be reviewed.
const cover = presetDesign("cherry-soda");

export default function ToolsPage() {
  return (
    <div className={styles.indexPage}>
      <SiteNavbar page="tools" />
      <main className={styles.index}>
        <h1>Tools</h1>
        <p>Make things for your own work, in Inspora’s style.</p>
        <div className={styles.toolGrid}>
          <Link href={"/tools/backgrounds" as Route} className={styles.toolCard}>
            <div className={styles.toolCardMedia}><StandInBackground design={{ ...cover, speed: 0.5 }} playing /></div>
            <div>
              <h2>Moving Backgrounds</h2>
              <p>Looping backgrounds for heroes, cards and wallpapers. Export as image, video, code or a prompt.</p>
            </div>
          </Link>
        </div>
      </main>
    </div>
  );
}
