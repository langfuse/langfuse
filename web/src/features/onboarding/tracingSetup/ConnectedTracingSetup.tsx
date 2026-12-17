import { useCallback, useEffect } from "react";
import { useShallow } from "zustand/react/shallow";

import { apiKeyRoleDisplay } from "@/src/features/apiKey/fns/apiKeyRoleDisplay";
import { onboardingApiKeyHint } from "@/src/features/apiKey/fns/onboardingApiKey";
import { showToast } from "@/src/features/notifications/showToast";
import { tracingSetupPrompt } from "@/src/features/open-in-agent/constants/promptTemplates";
import { useOpenInAgent } from "@/src/features/open-in-agent/hooks/useOpenInAgent";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useLangfuseBaseUrl } from "@/src/features/public-api/hooks/useLangfuseEnvCode";
import { api } from "@/src/utils/api";
import { copyTextToClipboard } from "@/src/utils/clipboard";
import { CODING_AGENTS } from "./constants/codingAgents";
import { useSetupKeys } from "./hooks/useSetupKeys";
import { selectVisit, useSetupVisitStore } from "./store/setupVisitStore";
import { TracingSetup } from "./TracingSetup";
import type { SetupPageName } from "./tracingSetupAnalytics";
import type { TracingSetupAction } from "./types";

type ConnectedTracingSetupProps = {
  projectId: string;
  pageName: SetupPageName;
  /** The first-trace check answered with no traces, or failed; until then, or a pick, the setup counts as not shown, so a table after it earns no "First trace received". */
  isNoTracesConfirmed: boolean;
};

/** The tracing setup in the app: the only impure part. Keys, visit memory, the remembered tool, the clipboard, links and events. */
export function ConnectedTracingSetup({
  projectId,
  pageName,
  isNoTracesConfirmed,
}: ConnectedTracingSetupProps) {
  const capture = usePostHogClientCapture();
  const baseUrl = useLangfuseBaseUrl();
  const utils = api.useUtils();
  const { keys, roleSelectionEnabled, createKeys, retryKeys } =
    useSetupKeys(projectId);
  const visit = useSetupVisitStore(useShallow(selectVisit(projectId)));
  const markSetupShown = useSetupVisitStore(
    (store) => store.actions.markSetupShown,
  );
  const dispatchToStore = useSetupVisitStore((store) => store.actions.dispatch);
  const dispatch = (action: TracingSetupAction) =>
    dispatchToStore(projectId, action);
  const state = visit.setup;
  const { rememberedTool, openInTool } = useOpenInAgent(
    projectId,
    tracingSetupPrompt.id,
  );
  const prompt = tracingSetupPrompt.build({});
  const setupPath = state.step === "setup" ? state.path : null;

  const markViewReported = useSetupVisitStore(
    (store) => store.actions.markViewReported,
  );
  const hasApiKeys =
    keys.status === "noAccess" ||
    keys.status === "error" ||
    keys.status === "loading"
      ? null
      : keys.status === "existing" || keys.status === "ready";

  /** Sends "setup viewed", once per project per visit; reads the store, not the render's copy, as strict mode runs the effect below twice on mount. */
  const reportViewed = useCallback(() => {
    if (selectVisit(projectId)(useSetupVisitStore.getState()).isViewReported)
      return;
    markViewReported(projectId);
    // hasApiKeys is null when the key list is unknown: no right to read it, the read failed, or it hasn't landed yet
    capture("onboarding:tracing_setup_viewed", { hasApiKeys, pageName });
  }, [projectId, hasApiKeys, pageName, markViewReported, capture]);

  // Once the check says no traces and the keys are known, so "hasApiKeys" is true to what the user sees. Only then does the setup count as shown for "First trace received"; a pick before that sends "setup viewed" alone.
  const isKeysKnown = keys.status !== "loading";
  useEffect(() => {
    if (!isKeysKnown || !isNoTracesConfirmed) return;
    reportViewed();
    if (!selectVisit(projectId)(useSetupVisitStore.getState()).isSetupShown)
      markSetupShown(projectId);
  }, [
    isKeysKnown,
    isNoTracesConfirmed,
    projectId,
    reportViewed,
    markSetupShown,
  ]);

  const createKeysIfNone = () => {
    if (keys.status === "none") return createKeys("pathPick");
    if (keys.status !== "loading") return;
    // A path picked before the key list is read makes its key once the list lands.
    utils.projectApiKeys.byProjectId
      .fetch({ projectId })
      .then((existing) => {
        if (existing.length === 0) createKeys("pathPick");
      })
      .catch(() => undefined);
  };

  return (
    <TracingSetup
      isLoading={false}
      state={state}
      projectId={projectId}
      keys={keys}
      baseUrl={baseUrl}
      keyHint={{
        ...onboardingApiKeyHint(roleSelectionEnabled),
        roleName: apiKeyRoleDisplay(roleSelectionEnabled ? "MEMBER" : "ADMIN")
          .name,
      }}
      manageKeysHref={`/project/${projectId}/settings/api-keys`}
      prompt={prompt}
      rememberedTool={rememberedTool}
      actions={{
        onPickPath: (path) => {
          reportViewed();
          dispatch({ type: "pickPath", path });
          capture("onboarding:tracing_path_selected", {
            setupPath: path,
            // back through "Pick target" to the other card
            isSwitch:
              state.step === "choice" &&
              state.previous !== undefined &&
              state.previous.path !== path,
          });
          createKeysIfNone();
        },
        onBackToChoice: () => dispatch({ type: "backToChoice" }),
        onPickAgent: (agent) => dispatch({ type: "pickAgent", agent }),
        onCopyPrompt: () => {
          copyTextToClipboard(prompt)
            .then(() => {
              dispatch({ type: "copyPrompt" });
              capture("onboarding:tracing_agent_prompt_copy_clicked", {
                projectId,
                promptId: tracingSetupPrompt.id,
                setupPath: setupPath ?? "app",
              });
            })
            .catch(() =>
              showToast({
                type: "ERROR",
                title: "Failed to copy to clipboard",
                analytics: {
                  operation: "onboarding_prompt.copy",
                  errorOrigin: "frontend",
                  errorCategory: "internal",
                },
              }),
            );
        },
        onOpenIn: (tool, href) => {
          dispatch({ type: "openInTool" });
          openInTool(tool, href);
        },
        onAfterCopyInstall: () => {
          dispatch({ type: "copyInstall" });
          if (state.step === "setup") {
            capture("onboarding:tracing_agent_install_copy_clicked", {
              codingAgent: state.agent,
            });
          }
        },
        onAfterCopyKeys: (scope) => {
          dispatch({ type: "copyEnv" });
          if (state.step === "setup") {
            capture("onboarding:tracing_keys_copy_clicked", {
              copyScope: scope,
              keysFormat: state.path === "app" ? "env" : state.agent,
              setupPath: state.path,
              hasInstallCommand:
                state.path === "codingAgent" &&
                CODING_AGENTS[state.agent].keysTarget.kind === "command",
            });
          }
        },
        onCreateKeys: () => createKeys("button"),
        onRetryKeys: retryKeys,
        onAfterManualLinkClick: (link) =>
          capture("onboarding:tracing_manual_docs_link_clicked", {
            projectId,
            link,
          }),
      }}
    />
  );
}
