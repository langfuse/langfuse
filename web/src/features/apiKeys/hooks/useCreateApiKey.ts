import { useEffect, useRef, useState } from "react";

import { type SystemRole } from "@langfuse/shared/src/db";

import {
  type ApiKeyCreateValues,
  type ApiKeyIssuedAs,
} from "@/src/features/apiKeys/components/ApiKeyCreateDialogContent";
import { type ApiKeyResource } from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  EMPTY_API_KEY_CREATE_ERRORS,
  type ApiKeyCreateErrors,
} from "@/src/features/public-api/constants/apiKeyCreateErrors";
import { parseApiKeyCreateError } from "@/src/features/public-api/fns/parseApiKeyCreateError";
import { api, reportNonTrpcError, reportTrpcError } from "@/src/utils/api";

/** useCreateApiKey creates a user key, or a service key on the org or a project, through apiKeys.create, keeping inline errors with the org they belong to. */
export function useCreateApiKey({
  orgId,
  userId,
  onCreated,
}: {
  orgId: string;
  /** userId is the caller, who owns the user keys they create. */
  userId: string | undefined;
  onCreated: (created: CreatedApiKeyResult) => void;
}) {
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const dialogSessionRef = useRef(0);
  const pendingSessionRef = useRef(0);

  const [errorState, setErrorState] = useState<{
    orgId: string;
    errors: ApiKeyCreateErrors;
  } | null>(null);

  useEffect(() => {
    return () => {
      dialogSessionRef.current += 1;
    };
  }, []);

  const handleMutationError = (error: unknown) => {
    const isInlineVisible =
      pendingSessionRef.current === dialogSessionRef.current;
    if (isInlineVisible) {
      setErrorState({ orgId, errors: parseApiKeyCreateError(error) });
    }
    reportTrpcError(error, "api-keys", { showToast: !isInlineVisible });
  };

  const mutCreate = api.apiKeys.create.useMutation({
    onSuccess: () => utils.apiKeys.invalidate(),
    onError: handleMutationError,
  });

  const clearErrors = () => {
    setErrorState(null);
  };

  const handleDialogDismiss = () => {
    dialogSessionRef.current += 1;
    setErrorState(null);
  };

  const createApiKey = async (values: ApiKeyCreateValues) => {
    const targetOrgId = orgId;
    pendingSessionRef.current = dialogSessionRef.current;
    setErrorState(null);

    try {
      const created = await mutCreate.mutateAsync({
        ...createScope(targetOrgId, userId, values),
        name: values.name,
        role: values.role,
        expiresAt: values.expiresAt,
      });

      onCreated({
        orgId: targetOrgId,
        issuedAs: values.issuedAs,
        resource: values.resource,
        secretKey: created.secretKey,
        role: values.role,
      });
      capture(`${captureScope(values.resource)}_settings:api_key_create`, {
        issuedAs: values.issuedAs,
        role: values.role,
        expiresAt: values.expiresAt?.toISOString() ?? null,
      });
    } catch (error) {
      reportNonTrpcError(error, "api-keys");
    }
  };

  const errors =
    errorState?.orgId === orgId
      ? errorState.errors
      : EMPTY_API_KEY_CREATE_ERRORS;

  return {
    createApiKey,
    isPending: mutCreate.isPending,
    errors,
    clearErrors,
    handleDialogDismiss,
  };
}

/** createScope is the apiKeys.create scope for the form: the caller's user key, a project key or an org key. */
function createScope(
  orgId: string,
  userId: string | undefined,
  { issuedAs, resource }: ApiKeyCreateValues,
):
  | { scope: "USER"; orgId: string; userId: string }
  | { scope: "PROJECT"; orgId: string; projectId: string }
  | { scope: "ORGANIZATION"; orgId: string } {
  if (issuedAs === "user") {
    if (!userId) throw new Error("User API keys need a signed-in user");
    return { scope: "USER", orgId, userId };
  }
  if ("projectId" in resource)
    return { scope: "PROJECT", orgId, projectId: resource.projectId };
  return { scope: "ORGANIZATION", orgId };
}

/** captureScope is the settings area a create event is reported under. */
function captureScope(resource: ApiKeyResource): "project" | "organization" {
  if ("projectId" in resource) return "project";
  return "organization";
}

/** CreatedApiKeyResult is a new key's secret, resource and role, with the org it was created in. */
type CreatedApiKeyResult = {
  orgId: string;
  issuedAs: ApiKeyIssuedAs;
  resource: ApiKeyResource;
  secretKey: string;
  role: SystemRole;
};
