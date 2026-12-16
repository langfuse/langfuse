import type { Session } from "next-auth";
import { activeFeaturePreviewFlags } from "@/src/features/feature-flags/available-flags";
import { isInternalViewEnabled } from "@/src/features/feature-flags/utils";
import { belongsToSessionEvalsProject } from "@/src/features/evals/sessionEvalsAccess";

/** Account menu and organization settings share this gate for the personal preview modal. */
export function canOpenPersonalFeaturePreviews({
  session,
  isLangfuseCloud,
}: {
  session: Session | null | undefined;
  isLangfuseCloud: boolean;
}): boolean {
  return (
    isInternalViewEnabled(session) ||
    belongsToSessionEvalsProject(session?.user) ||
    (activeFeaturePreviewFlags.length > 0 &&
      (isLangfuseCloud || session?.user?.v4BetaEnabled === true))
  );
}
