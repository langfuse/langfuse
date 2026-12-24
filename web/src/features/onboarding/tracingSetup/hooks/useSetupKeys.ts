import { useRef } from "react";
import { useShallow } from "zustand/react/shallow";

import { onboardingApiKeyCreateInput } from "@/src/features/apiKeys/fns/onboardingApiKey";
import { showToast } from "@/src/features/notifications/showToast";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useQueryProject } from "@/src/features/projects/hooks";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api, reportNonTrpcError } from "@/src/utils/api";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { selectVisit, useSetupVisitStore } from "../store/setupVisitStore";
import type { ProjectKeys } from "../types";

type CreateTrigger = "pathPick" | "button";

/** The keys the setup shows: made in this visit, already there, none yet, or not this user's to make; and how to make them. */
export function useSetupKeys(projectId: string): {
  keys: ProjectKeys;
  createKeys: (trigger: CreateTrigger) => void;
  retryKeys: () => void;
  hasExistingKeys: () => Promise<boolean>;
} {
  const capture = usePostHogClientCapture();
  const canCreate = useHasProjectAccess({ projectId, scope: "apiKeys:CUD" });
  const visit = useSetupVisitStore(useShallow(selectVisit(projectId)));
  const saveKeys = useSetupVisitStore((state) => state.actions.saveKeys);
  const utils = api.useUtils();
  const orgId = useQueryProject().organization?.id;
  const existingInput = existingKeysInput(orgId, projectId);
  // The projects with a key on its way, per project since the page stays mounted across projects; a ref, since two
  // picks from one render both see the mutation idle.
  const creatingFor = useRef(new Set<string>());

  // Read once, only to tell "no keys yet" from "already has keys"; the same call the API keys page makes.
  const existing = api.apiKeys.list.useQuery(existingInput, {
    enabled: canCreate && visit.keys === null && orgId !== undefined,
    staleTime: Infinity,
  });
  const create = api.apiKeys.create.useMutation({
    // Saved under the project in the mutation's own input; that project's id authenticates as the public key.
    onSuccess: (created, input) => {
      const createdFor = createdProjectId(input);
      saveKeys(createdFor, {
        publicKey: createdFor,
        secretKey: created.secretKey,
      });
      utils.apiKeys.invalidate().catch(() => undefined);
    },
    // Runs before the mutation's new state renders, so a failed create never shows as still creating.
    onSettled: (_created, _error, input) => {
      creatingFor.current.delete(createdProjectId(input));
    },
  });

  const createKeys = (trigger: CreateTrigger) => {
    if (
      !orgId ||
      !canCreate ||
      creatingFor.current.has(projectId) ||
      visit.keys
    )
      return;
    creatingFor.current.add(projectId);
    const input = onboardingApiKeyCreateInput(projectId);
    capture("onboarding:tracing_api_key_create_clicked", {
      role: input.role,
      createTrigger: trigger,
    });
    create
      .mutateAsync({ scope: "PROJECT", orgId, ...input, expiresAt: null })
      .catch((error: unknown) => {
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

  const hasExistingKeys = async () => {
    if (orgId === undefined) return true;
    const page = await utils.apiKeys.list.fetch(existingInput);
    return page.totalCount > 0;
  };

  return { keys: keysState(), createKeys, retryKeys, hasExistingKeys };

  function keysState(): ProjectKeys {
    if (visit.keys) return { status: "ready", keys: visit.keys };
    if (!canCreate) return { status: "noAccess" };
    if (creatingFor.current.has(projectId)) return { status: "creating" };
    if (existing.isError) return { status: "error" };
    if (!existing.isSuccess) return { status: "loading" };
    return existing.data.totalCount > 0
      ? { status: "existing" }
      : { status: "none" };
  }
}

/** existingKeysInput reads at most one of the project's keys, enough to tell whether it has any */
function existingKeysInput(orgId: string | undefined, projectId: string) {
  return {
    orgId: orgId ?? "",
    scopes: ["PROJECT" as const],
    projectId,
    page: 0,
    limit: 1,
  };
}

/** createdProjectId is the project a create input issues its key on */
function createdProjectId(input: { scope: string; projectId?: string }) {
  return input.projectId ?? "";
}
