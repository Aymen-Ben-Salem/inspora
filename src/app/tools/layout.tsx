import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { anyone, canUseTools } from "@/features/tools/access";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

// Preview only until the tools launch with the MCP. The proxy already answers 404 for /tools URLs this site
// doesn't serve (a layout's notFound() alone answers 200 there); this is the second line for every page.
export default function ToolsLayout({ children }: { children: ReactNode }) {
  if (!canUseTools(anyone)) notFound();
  return children;
}
