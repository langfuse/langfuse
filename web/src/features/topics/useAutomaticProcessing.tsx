import { getEvaluatorBlockMetadata } from "@langfuse/shared";
import { type TopicRule } from "@langfuse/shared/topics";
import { api, type RouterOutputs } from "@/src/utils/api";
import { type AutomaticProcessingState } from "./prepare-topics-actions";
import { topicModelsReady } from "./topic-setup-flow";

type StoredSettings = RouterOutputs["topics"]["modelSettings"];

/**
 * Automatic processing status and its single write. The paused notice's
 * "Keep off" and the dialog's Save share it, so writes never overlap.
 */
export function useAutomaticProcessing({
  projectId,
  rule,
  stored,
}: {
  projectId: string;
  /** The rule whose sampling the dialog edits; null with several rules. */
  rule: TopicRule | null;
  stored: StoredSettings | undefined;
}) {
  const mutation = useSetAutomaticProcessing(projectId);
  return {
    state: automaticProcessingState(stored),
    clearPause: () => mutation.mutate({ projectId, enabled: false }),
    // Sampling belongs to a rule; with several rules it is set per rule.
    save: ({
      enabled,
      sampling,
      ruleId = rule?.id,
    }: {
      enabled: boolean;
      sampling?: number;
      ruleId?: string;
    }) =>
      mutation.mutateAsync(
        ruleId && sampling !== undefined
          ? { projectId, enabled, sampling, ruleId }
          : { projectId, enabled },
      ),
    saving: mutation.isPending,
  };
}

function useSetAutomaticProcessing(projectId: string) {
  const utils = api.useUtils();
  return api.topics.setAutomaticProcessing.useMutation({
    onSuccess: () =>
      Promise.all([
        utils.topics.modelSettings.invalidate({ projectId }),
        // Sampling is saved on the map's rule.
        utils.topics.maps.invalidate({ projectId }),
      ]),
  });
}

/** The project-wide switch; a project whose maps were all deleted keeps its setup. */
function automaticProcessingState(
  stored: StoredSettings | undefined,
): AutomaticProcessingState {
  if (!stored || stored.enabled === null) return { status: "unconfigured" };
  if (stored.managedByOrganization && !topicModelsReady(stored))
    return { status: "paused", shortLabel: "Organization models unavailable" };
  if (stored.blockMessage)
    return {
      status: "paused",
      shortLabel: stored.blockReason
        ? getEvaluatorBlockMetadata(stored.blockReason).shortLabel
        : "Paused",
    };
  if (stored.enabled) return { status: "on" };
  return { status: "off" };
}
