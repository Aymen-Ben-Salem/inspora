import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { isToolsPreviewEnabled } from "@/features/tools/preview";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

// Every /tools route is Preview-only until the tools launch with the MCP.
export default function ToolsLayout({ children }: { children: ReactNode }) {
  if (!isToolsPreviewEnabled()) notFound();
  return children;
}
