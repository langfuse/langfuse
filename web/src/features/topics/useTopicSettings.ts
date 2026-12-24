import { api, type RouterOutputs } from "@/src/utils/api";
import { type TopicFacet, type TopicRule } from "@langfuse/shared/topics";
import { topicModelsReady } from "./topic-setup-flow";
import { useAutomaticProcessing } from "./useAutomaticProcessing";

type StoredSettings = RouterOutputs["topics"]["modelSettings"];
type Connection = RouterOutputs["llmApiKey"]["effective"]["data"][number];

export type ConfigureTopicsSettingsInput = {
  projectId: string;
  canWrite: boolean;
  stored: StoredSettings;
  traceIdleMs: number | null;
  connections: Connection[];
  facets: TopicFacet[];
  /** The project's only rule; null with none or several. */
  rule: TopicRule | null;
  rules: TopicRule[];
};

export type TopicSetupNoticeState = {
  status:
    | { kind: "paused"; message: string }
    | { kind: "missingOrganizationModels" }
    | { kind: "setup" }
    | { kind: "models" }
    | null;
};

/**
 * Topics setup state. The page wraps itself in `ConfigureTopicsDialogController`
 * and wires its `openDialog` into the header buttons and `TopicSetupNotice`.
 */
export function useTopicSettings({
  projectId,
  canWrite,
  facets,
  facetsReady,
}: {
  projectId: string;
  canWrite: boolean;
  facets: TopicFacet[];
  facetsReady: boolean;
}) {
  const settings = api.topics.modelSettings.useQuery({ projectId });
  const readinessSettings = api.topics.tracingReadinessSettings.useQuery({
    projectId,
  });
  // The maps overview lists the rules too; one query keeps them in one cache.
  const maps = api.topics.maps.useQuery({ projectId });
  const rules = maps.data?.rules;
  const managed = settings.data?.managedByOrganization;
  const connections = api.llmApiKey.effective.useQuery(
    { projectId },
    { enabled: Boolean(settings.data && !managed) },
  );
  const projectConnections = managed ? [] : connections.data?.data;
  const configured = settings.data && topicModelsReady(settings.data);
  const rule = rules?.length === 1 ? rules[0] : null;
  const automaticProcessing = useAutomaticProcessing({
    projectId,
    rule,
    stored: settings.data,
  });

  let status: TopicSetupNoticeState["status"] = null;
  if (managed && !configured) status = { kind: "missingOrganizationModels" };
  else if (settings.data?.blockMessage)
    status = { kind: "paused", message: settings.data.blockMessage };
  else if (
    settings.data &&
    (settings.data.enabled === null || !configured) &&
    facetsReady &&
    facets.length === 0
  )
    status = { kind: "setup" };
  else if (settings.data && !configured) status = { kind: "models" };

  const configureSettings: ConfigureTopicsSettingsInput | null =
    settings.data &&
    readinessSettings.data &&
    projectConnections &&
    rules !== undefined &&
    facetsReady
      ? {
          projectId,
          canWrite,
          stored: settings.data,
          traceIdleMs: readinessSettings.data.traceIdleMs,
          connections: projectConnections,
          facets,
          rule,
          rules,
        }
      : null;

  const configurationError =
    settings.error ??
    readinessSettings.error ??
    (managed ? null : connections.error) ??
    maps.error;

  return {
    stored: settings.data,
    configure: {
      settings: configureSettings,
      error: configurationError
        ? `Could not load Topics configuration: ${configurationError.message} Reload the page to retry.`
        : null,
    },
    automaticProcessing,
    notice: {
      status,
    } satisfies TopicSetupNoticeState,
  };
}
