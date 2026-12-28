import { ALIBABA_CLOUD_LEGACY_HOSTS } from "@/src/features/ai-gateway/constants/alibabaCloudRegions";

/** Regions without a shared DashScope domain require a workspace-dedicated host. */
export function alibabaCloudRegionRequiresWorkspaceId(region: string) {
  return !Object.hasOwn(ALIBABA_CLOUD_LEGACY_HOSTS, region);
}
