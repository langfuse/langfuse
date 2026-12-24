import { useState } from "react";

export const LARGE_DATASET_CONFIRMATION = {
  type: "confirmation" as const,
  title: "Large dataset",
  description:
    "This chart has more than 2,000 data points and may be slow to render. Add filters or use a coarser breakdown.",
  actionLabel: "Render anyway",
};

export function useLargeDatasetGuard(
  pointCount: number,
  overrideWarning: boolean,
) {
  const [forceRender, setForceRender] = useState(overrideWarning);
  return {
    shouldWarn: pointCount > 2000 && !forceRender,
    proceed: () => setForceRender(true),
  };
}
