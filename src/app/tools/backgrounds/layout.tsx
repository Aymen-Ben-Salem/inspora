import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { anyone, canUseTool } from "@/features/tools/access";

// Covers the editor, share links and the embed. An unfinished tool's pages are served on Preview only.
export default function BackgroundsLayout({ children }: { children: ReactNode }) {
  if (!canUseTool(anyone, "backgrounds")) notFound();
  return children;
}
