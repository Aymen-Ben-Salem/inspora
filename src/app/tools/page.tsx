import type { Metadata } from "next";
import type { Route } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteNavbar } from "@/components/site-navbar";
import { LiveCanvas } from "@/components/tools/backgrounds/live-canvas";
import { anyone, toolsFor } from "@/features/tools/access";
import { DEFAULT_PRESET, presetById, presetDesign } from "@/features/tools/backgrounds/presets";
import { toolHref, type ToolSlug } from "@/features/tools/list";
import styles from "@/components/tools/tools.module.css";

export const metadata: Metadata = {
  title: "Tools — Preview",
  description: "Design tools from Inspora.",
};

// What each tool's card shows.
const covers: Record<ToolSlug, ReactNode> = {
  backgrounds: <LiveCanvas design={{ ...presetDesign(presetById("cherry-soda") ?? DEFAULT_PRESET), speed: 0.5 }} playing className={styles.liveCanvas} />,
};

// Lists the tools access.ts serves here: Preview has every tool and tags unfinished ones "In progress";
// the launched site lists finished tools only, and never an empty page of teasers.
export default function ToolsPage() {
  const tools = toolsFor(anyone);
  if (tools.length === 0) notFound();
  return (
    <div className={styles.indexPage}>
      <SiteNavbar page="tools" />
      <main className={styles.index}>
        <h1>Tools</h1>
        <p>Make things for your own work, in Inspora’s style.</p>
        <div className={styles.toolGrid}>
          {tools.map((tool) => (
            <Link key={tool.slug} href={toolHref(tool) as Route} className={styles.toolCard}>
              <div className={styles.toolCardMedia}>{covers[tool.slug]}</div>
              <div>
                <h2>
                  {tool.name}
                  {tool.finished ? null : <span className={styles.toolStatus}>In progress</span>}
                </h2>
                <p>{tool.summary}</p>
              </div>
            </Link>
          ))}
        </div>
      </main>
    </div>
  );
}
