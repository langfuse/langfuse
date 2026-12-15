import { useUiCustomization } from "@/src/ee/features/ui-customization/useUiCustomization";
import { isGatewayFeedbackVisible } from "@/src/features/ai-gateway/fns/isGatewayFeedbackVisible";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";

/** Whether the current deployment allows showing the AI Gateway feedback card. */
export function useIsGatewayFeedbackVisible() {
  const { isLangfuseCloud, region } = useLangfuseCloudRegion();
  const uiCustomization = useUiCustomization();

  return isGatewayFeedbackVisible({
    isLangfuseCloud,
    region,
    hasCustomSupportHref: Boolean(uiCustomization?.supportHref),
  });
}
