import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { anyone, canUseToolDevPages } from "@/features/tools/access";

// The team's pages for checking builds (contact sheets): Preview only, even once the tool launches.
export default function BackgroundsDevLayout({ children }: { children: ReactNode }) {
  if (!canUseToolDevPages(anyone, "backgrounds")) notFound();
  return children;
}
