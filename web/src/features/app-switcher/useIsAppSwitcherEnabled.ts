import { env } from "@/src/env.mjs";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";

/** Whether the top bar shows the switcher to the other ClickHouse apps: internal users on Langfuse Cloud. */
export function useIsAppSwitcherEnabled() {
  const isInternal = useInternalFeaturesEnabled();
  return isInternal && Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION);
}
