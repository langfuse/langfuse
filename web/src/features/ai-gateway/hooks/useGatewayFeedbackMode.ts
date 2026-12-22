import { useUiCustomization } from "@/src/ee/features/ui-customization/useUiCustomization";
import { getGatewayFeedbackMode } from "@/src/features/ai-gateway/fns/getGatewayFeedbackMode";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";

/** Which AI Gateway feedback card mode applies to this deployment. */
export function useGatewayFeedbackMode() {
  const { isLangfuseCloud, region } = useLangfuseCloudRegion();
  const uiCustomization = useUiCustomization();

  return getGatewayFeedbackMode({
    isLangfuseCloud,
    region,
    hasCustomSupportHref: Boolean(uiCustomization?.supportHref),
  });
}
