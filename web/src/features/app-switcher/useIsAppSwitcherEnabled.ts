import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";

/** Whether the top bar shows the switcher to the other ClickHouse apps: internal users on Langfuse Cloud. */
export function useIsAppSwitcherEnabled() {
  const isInternal = useInternalFeaturesEnabled();
  const { isLangfuseCloud } = useLangfuseCloudRegion();
  return isInternal && isLangfuseCloud;
}
