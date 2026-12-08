import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { anyone, canUseTool } from "@/features/tools/access";

// Image Effects is unfinished: Preview serves it, the launched site doesn't (the proxy answers 404 first).
export default function EffectsLayout({ children }: { children: ReactNode }) {
  if (!canUseTool(anyone, "effects")) notFound();
  return children;
}
