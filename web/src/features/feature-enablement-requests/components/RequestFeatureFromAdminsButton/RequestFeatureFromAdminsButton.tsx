import { Button } from "@/src/components/design-system/Button/Button";
import {
  FEATURE_REQUESTED_BUTTON_LABEL,
  type RequestableFeature,
  requestableFeatures,
} from "@/src/features/feature-enablement-requests/features";

export type RequestFeatureFromAdminsButtonProps = {
  feature: RequestableFeature;
  isRequested?: boolean;
  isPending?: boolean;
  onRequest: () => void;
};

/** Primary button letting a non-admin member ask organization admins to enable or set up a feature. */
export function RequestFeatureFromAdminsButton({
  feature,
  isRequested = false,
  isPending = false,
  onRequest,
}: RequestFeatureFromAdminsButtonProps) {
  const text = isRequested
    ? FEATURE_REQUESTED_BUTTON_LABEL
    : requestableFeatures[feature].requestButtonLabel;

  return (
    <Button
      variant="primary"
      text={text}
      loading={isPending}
      disabled={isRequested}
      onClick={onRequest}
    />
  );
}
