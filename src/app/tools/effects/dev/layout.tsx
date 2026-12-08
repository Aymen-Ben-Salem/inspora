import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { anyone, canOpenToolsPath } from "@/features/tools/access";

// The team's pages for Image Effects (the engine test of ticket 03): Preview only, even once the tool launches.
// The proxy answers 404 before anything renders; this is the second line.
export default function EffectsDevLayout({ children }: { children: ReactNode }) {
  if (!canOpenToolsPath(anyone, "/tools/effects/dev")) notFound();
  return children;
}
