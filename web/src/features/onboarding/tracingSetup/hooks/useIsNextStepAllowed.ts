import { useUiCustomization } from "@/src/ee/features/ui-customization/useUiCustomization";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useIsMobile } from "@/src/hooks/use-mobile";

/** Whether the table may offer the next step toward a first evaluator: the person can add the model connection it needs, evaluation isn't hidden from the navigation, and the screen is wider than a phone's. */
export function useIsNextStepAllowed(projectId: string): boolean {
  const canAddConnection = useHasProjectAccess({
    projectId,
    scope: "llmApiKeys:create",
  });
  const uiCustomization = useUiCustomization();
  const isPhone = useIsMobile();
  const isEvaluationVisible =
    !uiCustomization || uiCustomization.visibleModules.includes("evaluation");
  return canAddConnection && isEvaluationVisible && !isPhone;
}
