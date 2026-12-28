import { ALIBABA_CLOUD_WORKSPACE_ID_PATTERN } from "@/src/features/ai-gateway/constants/alibabaCloudRegions";

/** Whether the string is a valid Alibaba Cloud Model Studio workspace ID DNS label. */
export function isAlibabaCloudWorkspaceId(value: string) {
  return ALIBABA_CLOUD_WORKSPACE_ID_PATTERN.test(value.trim());
}
