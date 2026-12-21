import { useRef } from "react";
import { useSession } from "next-auth/react";
import { useShallow } from "zustand/react/shallow";
import { getSystemRoles } from "@langfuse/shared/rbac";

import { onboardingApiKeyCreateInput } from "@/src/features/apiKey/fns/onboardingApiKey";
import { showToast } from "@/src/features/notifications/showToast";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api, reportNonTrpcError } from "@/src/utils/api";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { selectVisit, useSetupVisitStore } from "../store/setupVisitStore";
import type { ProjectKeys } from "../types";

type CreateTrigger = "pathPick" | "button";

/** The keys the setup shows: made in this visit, already there, none yet, or not this user's to make; and how to make them. */
export function useSetupKeys(projectId: string): {
  keys: ProjectKeys;
  roleSelectionEnabled: boolean;
  createKeys: (trigger: CreateTrigger) => void;
  retryKeys: () => void;
} {
  const capture = usePostHogClientCapture();
  const { data: session } = useSession();
  const roleSelectionEnabled =
    session?.environment?.apiKeyProjectRoleSelectionEnabled ?? false;
  const canCreate = useHasProjectAccess({ projectId, scope: "apiKeys:CUD" });
  const visit = useSetupVisitStore(useShallow(selectVisit(projectId)));
  const saveKeys = useSetupVisitStore((state) => state.actions.saveKeys);
  const utils = api.useUtils();
  // The projects with a key on its way, per project since the page stays mounted across projects; a ref, since two
  // picks from one render both see the mutation idle.
  const creatingFor = useRef(new Set<string>());

  // Read once, only to tell "no keys yet" from "already has keys"; the same call the API keys page makes.
  const existing = api.projectApiKeys.byProjectId.useQuery(
    { projectId },
    { enabled: canCreate && visit.keys === null, staleTime: Infinity },
  );
  const create = api.projectApiKeys.create.useMutation({
    // Saved under the project in the mutation's own input; that project's id authenticates as the public key.
    onSuccess: (created, input) => {
      saveKeys(input.projectId, {
        publicKey: input.projectId,
        secretKey: created.secretKey,
      });
      utils.projectApiKeys.invalidate().catch(() => undefined);
    },
    // Runs before the mutation's new state renders, so a failed create never shows as still creating.
    onSettled: (_created, _error, input) => {
      creatingFor.current.delete(input.projectId);
    },
  });

  const createKeys = (trigger: CreateTrigger) => {
    if (!canCreate || creatingFor.current.has(projectId) || visit.keys) return;
    creatingFor.current.add(projectId);
    const input = onboardingApiKeyCreateInput(projectId, roleSelectionEnabled);
    capture("onboarding:tracing_api_key_create_clicked", {
      role: input.role ?? getSystemRoles({ owner: "project", legacy: true })[0],
      createTrigger: trigger,
    });
    create.mutateAsync(input).catch((error: unknown) => {
      reportNonTrpcError(error, "setup");
      showToast({
        type: "ERROR",
        title: "Failed to create API keys",
        analytics: classifyTrpcToastError(error, "project_api_key.create"),
      });
    });
  };

  const retryKeys = () => {
    existing.refetch().catch(() => undefined);
  };

  return { keys: keysState(), roleSelectionEnabled, createKeys, retryKeys };

  function keysState(): ProjectKeys {
    if (visit.keys) return { status: "ready", keys: visit.keys };
    if (!canCreate) return { status: "noAccess" };
    if (creatingFor.current.has(projectId)) return { status: "creating" };
    if (existing.isError) return { status: "error" };
    if (!existing.isSuccess) return { status: "loading" };
    return existing.data.length > 0
      ? { status: "existing" }
      : { status: "none" };
  }
}
