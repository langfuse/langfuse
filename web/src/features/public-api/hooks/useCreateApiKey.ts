import { useEffect, useRef, useState } from "react";

import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { type ApiKeyCreateValues } from "@/src/features/public-api/components/ApiKeyCreateDialogContent";
import {
  EMPTY_API_KEY_CREATE_ERRORS,
  type ApiKeyCreateErrors,
} from "@/src/features/public-api/constants/apiKeyCreateErrors";
import { parseApiKeyCreateError } from "@/src/features/public-api/fns/parseApiKeyCreateError";
import { api, reportNonTrpcError, reportTrpcError } from "@/src/utils/api";

type ApiKeyScope = "project" | "organization";

type CreatedApiKeyResult = {
  entityId: string;
  secretKey: string;
  role: ApiKeyCreateValues["role"];
};

export function useCreateApiKey({
  entityId,
  scope,
  onCreated,
}: {
  entityId: string;
  scope: ApiKeyScope;
  onCreated: (created: CreatedApiKeyResult) => void;
}) {
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const dialogSessionRef = useRef(0);
  const pendingSessionRef = useRef(0);
  // isPending reaches the dialog a render after the mutation starts, so a
  // second Enter in that gap would mint a second key
  const creatingRef = useRef(false);

  const [errorState, setErrorState] = useState<{
    entityId: string;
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
      setErrorState({
        entityId,
        errors: parseApiKeyCreateError(error),
      });
    }
    reportTrpcError(error, "api-keys", { showToast: !isInlineVisible });
  };

  const mutCreateProjectApiKey = api.projectApiKeys.create.useMutation({
    onSuccess: () => utils.projectApiKeys.invalidate(),
    onError: handleMutationError,
  });
  const mutCreateOrgApiKey = api.organizationApiKeys.create.useMutation({
    onSuccess: () => utils.organizationApiKeys.invalidate(),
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
    if (creatingRef.current) return;
    creatingRef.current = true;
    const targetEntityId = entityId;
    const requestSession = dialogSessionRef.current;
    pendingSessionRef.current = requestSession;
    setErrorState(null);

    try {
      const created =
        scope === "project"
          ? await mutCreateProjectApiKey.mutateAsync({
              projectId: targetEntityId,
              name: values.name || undefined,
              ...(values.role === undefined ? {} : { role: values.role }),
              expiresAt: values.expiresAt,
            })
          : await mutCreateOrgApiKey.mutateAsync({
              orgId: targetEntityId,
              name: values.name || undefined,
              ...(values.role === undefined ? {} : { role: values.role }),
              expiresAt: values.expiresAt,
            });

      onCreated({
        entityId: targetEntityId,
        secretKey: created.secretKey,
        role: values.role,
      });
      capture(`${scope}_settings:api_key_create`, {
        role: values.role,
        expiresAt: values.expiresAt?.toISOString() ?? null,
      });
    } catch (error) {
      reportNonTrpcError(error, "api-keys");
    } finally {
      creatingRef.current = false;
    }
  };

  const errors =
    errorState?.entityId === entityId
      ? errorState.errors
      : EMPTY_API_KEY_CREATE_ERRORS;

  return {
    createApiKey,
    isPending: mutCreateProjectApiKey.isPending || mutCreateOrgApiKey.isPending,
    errors,
    clearErrors,
    handleDialogDismiss,
  };
}
