import type { Metadata } from "next";
import type { Route } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteNavbar } from "@/components/site-navbar";
import { LiveCover } from "@/components/tools/backgrounds/live-cover";
import { anyone, toolsFor } from "@/features/tools/access";
import { DEFAULT_PRESET, presetById, presetDesign } from "@/features/tools/backgrounds/presets";
import { OPENING_IMAGE, libraryUrl } from "@/features/tools/effects/library";
import { toolHref, type ToolSlug } from "@/features/tools/list";
import styles from "@/components/tools/tools.module.css";

export const metadata: Metadata = {
  title: "Tools — Preview",
  description: "Design tools from Inspora.",
};

const media = process.env.R2_PUBLIC_BASE_URL;

// What each tool's card shows.
const covers: Record<ToolSlug, ReactNode> = {
  backgrounds: <LiveCover design={{ ...presetDesign(presetById("cherry-soda") ?? DEFAULT_PRESET), speed: 0.5 }} />,
  // The library's opening picture under a dot screen (no script: the card stays light).
  effects: media ? (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className={styles.coverImage} src={libraryUrl(media, OPENING_IMAGE, "tile")} alt="" loading="lazy" decoding="async" />
      <span className={styles.coverDots} aria-hidden="true" />
    </>
  ) : null,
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
