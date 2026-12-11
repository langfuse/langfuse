import type { ReactNode } from "react";

import { EvaluatorGallerySectionHeader } from "@/src/features/evals/v2/components/EvaluatorGallerySectionHeader/EvaluatorGallerySectionHeader";

export function EvaluatorRecommendedCards({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="@container flex flex-col gap-3">
      <EvaluatorGallerySectionHeader label={label} />
      <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-3">{children}</div>
    </div>
  );
}
