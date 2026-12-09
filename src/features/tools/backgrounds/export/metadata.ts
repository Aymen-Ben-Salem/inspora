import { SITE_URL } from "@/lib/seo";
import { type FileCredits, creditsForFile } from "../../export/metadata";
import { type Credit, leadCredit } from "../credits";
import type { LookId } from "../looks/types";

/** What a Moving Backgrounds file says about itself: the tool with the design's link, and the work it is after. */
export function fileCredits(credits: readonly Credit[], design: { look: LookId }, code: string): FileCredits {
  return creditsForFile(`Inspora Moving Backgrounds, ${SITE_URL}/tools/backgrounds#${code}`, credits, leadCredit(credits, design));
}
