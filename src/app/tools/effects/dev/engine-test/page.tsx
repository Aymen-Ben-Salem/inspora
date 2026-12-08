// THROWAWAY: Image Effects ticket 03, the engine test (Preview only). Ticket 04 deletes this route.
import type { Metadata } from "next";
import { SiteNavbar } from "@/components/site-navbar";
import { EngineTest } from "@/components/tools/effects/engine-test/engine-test";
import styles from "@/components/tools/tools.module.css";

export const metadata: Metadata = {
  title: "Engine test — Preview",
  description: "Image Effects ticket 03: five effects timed on the page, in workers and on the GPU.",
  robots: { index: false, follow: false },
};

export default function EngineTestPage() {
  return (
    <div className={styles.indexPage}>
      <SiteNavbar page="tools" />
      <EngineTest />
    </div>
  );
}
