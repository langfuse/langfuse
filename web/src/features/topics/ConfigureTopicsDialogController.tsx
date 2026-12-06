import { useRef, useState, type ReactNode } from "react";
import { formatDistanceToNow } from "date-fns";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { env } from "@/src/env.mjs";
import { type JudgeModel } from "@/src/features/evals/v2/judgeModel";
import { api } from "@/src/utils/api";
import { getEvaluatorBlockMetadata } from "@langfuse/shared";
import {
  topicsModelSettingsSchema,
  type TopicsModelSlotName,
} from "@langfuse/shared/topics";
import {
  ConfigureTopicsDialog,
  type ConfigureTopicsSaveDraft,
  type TopicSlotCheck,
} from "./ConfigureTopicsDialog";
import { type ConfigureTopicsSettingsInput } from "./useTopicSettings";
import { topicsSetupPayload } from "./topics-setup";
import { resolveTopicModelSlot, topicModelsFor } from "./topic-setup-flow";

type ConfigureTopicsDialogControllerProps = {
  projectId: string;
  settings: ConfigureTopicsSettingsInput | null;
  children: (control: { openDialog: () => void }) => ReactNode;
};

/**
 * Owns the Topics Settings dialog. Wrap the shared parent and pass
 * `openDialog` to every opener, e.g. the header button and the setup screen.
 * Openers stay disabled until `settings` has loaded. Every Save write outlives
 * a close, so a reopened dialog cannot start an overlapping save.
 */
export function ConfigureTopicsDialogController({
  projectId,
  settings,
  children,
}: ConfigureTopicsDialogControllerProps) {
  const writes = useSettingsWrites(projectId);
  return (
    <DialogController
      renderDialog={({ closeDialog }) =>
        settings ? (
          <ConfigureTopicsSettings
            {...settings}
            writes={writes}
            closeDialog={closeDialog}
          />
        ) : null
      }
    >
      {({ openDialog }) => {
        function openConfigureDialog() {
          openDialog();
        }
        return children({ openDialog: openConfigureDialog });
      }}
    </DialogController>
  );
}

function ConfigureTopicsSettings({
  projectId,
  canWrite,
  stored,
  traceIdleMs,
  connections,
  rules,
  writes: { save, setAutomaticProcessing, setRuleEnabled },
  closeDialog,
}: ConfigureTopicsSettingsInput & {
  writes: ReturnType<typeof useSettingsWrites>;
  closeDialog: () => void;
}) {
  const requests = useRef({ summary: 0, embedding: 0, clustering: 0 });
  const [checks, setChecks] = useState<
    Record<TopicsModelSlotName, TopicSlotCheck>
  >(() => ({
    summary: stored.summary ? { status: "ok" } : { status: "idle" },
    embedding: stored.embedding ? { status: "ok" } : { status: "idle" },
    clustering: stored.clustering ? { status: "ok" } : { status: "idle" },
  }));
  const [saveError, setSaveError] = useState<string | null>(null);
  const test = api.topics.testModelSettings.useMutation();
  // Fetched on every open: the first summary can be embedded while the page
  // stays open. The server still rejects a change, so a failed read only hides
  // the warning.
  const hasEmbeddings = api.topics.hasCurrentEmbeddings.useQuery({ projectId });
  const utils = api.useUtils();
  const providerGroups = connections.map<[string, string[]]>((connection) => [
    connection.provider,
    topicModelsFor(connection, "chat"),
  ]);
  const embeddingGroups = connections
    .map<[string, string[]]>((connection) => [
      connection.provider,
      topicModelsFor(
        connection,
        "embedding",
        stored.embedding?.provider === connection.provider
          ? stored.embedding.model
          : null,
      ),
    ])
    .filter(([, models]) => models.length > 0);
  const draft = {
    summary: stored.summary,
    embedding: stored.embedding,
    embeddingDimensions: String(stored.embeddingDimensions),
    clustering: stored.clustering,
    idleSeconds: String((traceIdleMs ?? 600_000) / 1000),
    // Empty means "not overridden": the env LANGFUSE_TOPICS_LLM_TIMEOUT_MS
    // applies, so a settings save must not pin 60s into the project.
    llmTimeoutSeconds: stored.processing?.llmTimeoutMs
      ? String(stored.processing.llmTimeoutMs / 1000)
      : "",
    maxOutputTokens: String(stored.processing?.maxOutputTokens ?? 512),
    maxRetries: String(stored.processing?.maxRetries ?? 2),
    maxConcurrentLlmCalls: stored.processing?.maxConcurrentLlmCalls
      ? String(stored.processing.maxConcurrentLlmCalls)
      : "",
    hasEmbeddings: hasEmbeddings.data ?? false,
    automaticProcessing: stored.enabled ?? false,
  };
  const paused = stored.blockMessage
    ? {
        shortLabel: stored.blockReason
          ? getEvaluatorBlockMetadata(stored.blockReason).shortLabel
          : "Paused",
        pausedAgo: stored.blockedAt
          ? formatDistanceToNow(new Date(stored.blockedAt), { addSuffix: true })
          : "just now",
        message: stored.blockMessage,
      }
    : null;

  const commitSlot = (
    slot: TopicsModelSlotName,
    model: JudgeModel,
    dimensions: string,
  ) => {
    const parsedDimensions =
      topicsModelSettingsSchema.shape.embeddingDimensions.safeParse(
        Number(dimensions),
      );
    if (slot === "embedding" && !parsedDimensions.success) {
      setChecks((current) => ({
        ...current,
        embedding: {
          status: "error",
          message: parsedDimensions.error.issues[0]?.message,
        },
      }));
      return;
    }
    const value = resolveTopicModelSlot(
      model,
      connections,
      slot === "embedding" ? "embedding" : "chat",
      slot === "embedding" ? stored.embedding : null,
    );
    if (!value) {
      setChecks((current) => ({
        ...current,
        [slot]: {
          status: "error",
          message: "Choose a model from a connection in this project.",
        },
      }));
      return;
    }
    const request = ++requests.current[slot];
    setChecks((current) => ({ ...current, [slot]: { status: "testing" } }));
    test
      .mutateAsync({
        projectId,
        summary: slot === "summary" ? value : null,
        embedding: slot === "embedding" ? value : null,
        embeddingDimensions: parsedDimensions.success
          ? parsedDimensions.data
          : stored.embeddingDimensions,
        clustering: slot === "clustering" ? value : null,
      })
      .then((errors) => {
        if (requests.current[slot] !== request) return;
        const message = errors[slot];
        setChecks((current) => ({
          ...current,
          [slot]: message ? { status: "error", message } : { status: "ok" },
        }));
      })
      .catch((error: unknown) => {
        if (requests.current[slot] !== request) return;
        setChecks((current) => ({
          ...current,
          [slot]: {
            status: "error",
            message:
              error instanceof Error ? error.message : "The test call failed.",
          },
        }));
      });
  };

  const onSave = async (value: ConfigureTopicsSaveDraft) => {
    setSaveError(null);
    const parsedDimensions =
      topicsModelSettingsSchema.shape.embeddingDimensions.safeParse(
        Number(value.embeddingDimensions),
      );
    if (!parsedDimensions.success)
      throw new Error(
        parsedDimensions.error.issues[0]?.message ??
          "Check the embedding dimensions.",
      );
    const summary = resolveTopicModelSlot(value.summary, connections, "chat");
    const embedding = resolveTopicModelSlot(
      value.embedding,
      connections,
      "embedding",
      stored.embedding,
    );
    const clustering = resolveTopicModelSlot(
      value.clustering,
      connections,
      "chat",
    );
    const { processing } = value;
    const turnOn = Boolean(processing?.enabled && !stored.enabled);
    const turnOff = Boolean(
      processing && !processing.enabled && stored.enabled,
    );
    if (
      (processing?.enabled ?? stored.enabled) &&
      (!summary || !embedding || !clustering)
    )
      throw new Error("Choose a model from a connection in this project.");
    let processingWritten = false;
    try {
      // Off before the models, so saving them doesn't re-test every model.
      if (turnOff) {
        await setAutomaticProcessing.mutateAsync({ projectId, enabled: false });
        processingWritten = true;
      }
      await save.mutateAsync({
        projectId,
        ...topicsSetupPayload(value, {
          summary,
          embedding,
          embeddingDimensions: parsedDimensions.data,
          clustering,
        }),
      });
      // Map changes land before Topics turns on, so no map runs that the user paused.
      for (const change of processing?.ruleChanges ?? []) {
        await setRuleEnabled.mutateAsync({ projectId, ...change });
        processingWritten = true;
      }
      if (turnOn) {
        await setAutomaticProcessing.mutateAsync({ projectId, enabled: true });
        processingWritten = true;
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not save Topics.";
      setSaveError(message);
      throw error;
    } finally {
      // A later step can fail after earlier writes landed; refresh either way.
      if (processingWritten)
        await Promise.all([
          utils.topics.modelSettings.invalidate({ projectId }),
          utils.topics.maps.invalidate({ projectId }),
        ]);
    }
  };

  return (
    <ConfigureTopicsDialog
      providerGroups={providerGroups}
      embeddingProviderGroups={embeddingGroups}
      draft={draft}
      closeDialog={closeDialog}
      canWrite={canWrite}
      saving={
        save.isPending ||
        setAutomaticProcessing.isPending ||
        setRuleEnabled.isPending
      }
      saveError={saveError}
      slotChecks={checks}
      onSlotCommit={commitSlot}
      onConfigureProviders={() => {
        window.open(
          `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/project/${projectId}/settings/llm-connections`,
          "_blank",
          "noopener,noreferrer",
        );
      }}
      onSave={onSave}
      processingControl={
        stored.enabled !== null
          ? {
              enabled: stored.enabled,
              rules: rules.map((rule) => ({
                id: rule.id,
                name: rule.name,
                enabled: rule.enabled !== false,
                sampling: rule.sampling,
                facetCount: rule.facetIds.length,
              })),
            }
          : undefined
      }
      {...(paused
        ? { notice: "paused" as const, ...paused }
        : { notice: "none" as const })}
    />
  );
}

function useSettingsWrites(projectId: string) {
  const utils = api.useUtils();
  return {
    save: api.topics.saveSetup.useMutation({
      onSuccess: () => {
        utils.topics.modelSettings.invalidate({ projectId });
        utils.topics.facets.invalidate({ projectId });
        utils.topics.tracingReadinessSettings.invalidate({ projectId });
      },
    }),
    setAutomaticProcessing: api.topics.setAutomaticProcessing.useMutation(),
    setRuleEnabled: api.topics.setRuleEnabled.useMutation(),
  };
}
