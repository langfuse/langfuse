import {
  useInAppAiAgent,
  useIsInAppAgentLauncherVisible,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import {
  useOrgAiFeaturesEnabled,
  useQueryProjectOrOrganization,
} from "@/src/features/projects/hooks";

/** Halo prompt state for create flows.
 * Pending until org AI Features is known, so the field does not change shape
 * after it is shown. Hidden wherever the Halo launcher is hidden. With AI
 * Features off the field is shown disabled and nothing is sent to the
 * assistant. */
export function useHaloComposer() {
  const aiFeaturesEnabled = useOrgAiFeaturesEnabled();
  const isLauncherVisible = useIsInAppAgentLauncherVisible();
  const { isAvailable, openAssistant, submit } = useInAppAiAgent();
  const { organization } = useQueryProjectOrOrganization();

  if (aiFeaturesEnabled === undefined) {
    return { status: "pending" as const };
  }
  if (!isLauncherVisible || !isAvailable || !organization) {
    return { status: "hidden" as const };
  }
  if (!aiFeaturesEnabled) {
    return {
      status: "aiFeaturesOff" as const,
      organizationId: organization.id,
    };
  }
  return { status: "ready" as const, openAssistant, submit };
}

/** The states that render a Halo prompt field. */
export type HaloComposerState = Extract<
  ReturnType<typeof useHaloComposer>,
  { status: "ready" | "aiFeaturesOff" }
>;

export function visibleHaloComposer(
  halo: ReturnType<typeof useHaloComposer>,
): HaloComposerState | undefined {
  return halo.status === "ready" || halo.status === "aiFeaturesOff"
    ? halo
    : undefined;
}
