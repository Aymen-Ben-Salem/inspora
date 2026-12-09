import "server-only";

import { designFormat } from "../formats";
import type { ToolSlug } from "../list";
import { toolsData } from "../server-data";
import { lookUpShare } from "./open";

/** A /s/ address looked up in the site's database, for the proxy (loaded only when such an address is asked for). */
export const lookUpShareNow = (tool: ToolSlug, segment: string) => lookUpShare(toolsData, tool, segment, designFormat);
