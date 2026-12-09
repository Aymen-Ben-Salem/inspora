import type { Metadata } from "next";
import { SiteNavbar } from "@/components/site-navbar";
import { EffectsSheet } from "@/components/tools/effects/dev/effects-sheet";
import styles from "@/components/tools/tools.module.css";

export const metadata: Metadata = {
  title: "Effects sheet — Preview",
  description: "Image Effects for the team: every effect the engine has, drawn and timed.",
  robots: { index: false, follow: false },
};

// The team's effects sheet (Preview only, see layout.tsx): every effect the engine has, at its defaults on two
// library pictures, timed. `?only=halftone,dither` shows just those, to check that only they download.
export default async function EffectsSheetPage({ searchParams }: { searchParams: Promise<{ only?: string }> }) {
  const { only } = await searchParams;
  return (
    <div className={styles.indexPage}>
      <SiteNavbar page="tools" />
      <EffectsSheet media={process.env.R2_PUBLIC_BASE_URL ?? ""} only={only ? only.split(",") : null} />
    </div>
  );
}
