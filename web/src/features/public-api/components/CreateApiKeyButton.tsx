/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { Button } from "@/src/components/ui/button";
import { Dialog, DialogTrigger } from "@/src/components/ui/dialog";
import { useState } from "react";
import { PlusIcon } from "@langfuse/icons";
import { type Session } from "next-auth";
import { useSession } from "next-auth/react";
import { type SystemRole } from "@langfuse/shared/src/db";
import {
  apiKeyRoleDisabledReason,
  type ApiKeyResource,
} from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { useLangfuseBaseUrl } from "@/src/features/public-api/hooks/useLangfuseEnvCode";
import { useCreateApiKey } from "@/src/features/public-api/hooks/useCreateApiKey";
import {
  ApiKeyCreateDialogContent,
  type ApiKeyCreateValues,
} from "@/src/features/public-api/components/ApiKeyCreateDialogContent";

type ApiKeyScope = "project" | "organization";

export function CreateApiKeyButton(props: {
  entityId: string;
  scope: ApiKeyScope;
}) {
  const [open, setOpen] = useState(false);
  // Kept with the entity it was created for, so a creation that resolves
  // after switching entities never shows under the new one.
  const [createdKey, setCreatedKey] = useState<CreatedKey | null>(null);
  const shownKey = keyForEntity(createdKey, props.entityId);
  const baseUrl = useLangfuseBaseUrl();
  const roleDisabledReason = useRoleDisabledReason(props.scope, props.entityId);

  const { createApiKey, isPending, errors, clearErrors, handleDialogDismiss } =
    useCreateApiKey({
      entityId: props.entityId,
      scope: props.scope,
      onCreated: (created) => {
        setCreatedKey(created);
      },
    });

  const handleOpenChange = (newOpen: boolean) => {
    if (!newOpen && isPending) return;
    setOpen(newOpen);
    if (!newOpen) {
      setCreatedKey(null);
      handleDialogDismiss();
    }
  };

  const dialogContent = () => {
    if (shownKey === null) {
      return (
        <ApiKeyCreateDialogContent
          type="form"
          scope={props.scope}
          onSubmit={createApiKey}
          isPending={isPending}
          expirationError={errors.expirationError}
          nameError={errors.nameError}
          formError={errors.formError}
          onClearErrors={clearErrors}
          roleDisabledReason={roleDisabledReason}
        />
      );
    }
    if (props.scope === "project") {
      return (
        <ApiKeyCreateDialogContent
          type="detail"
          scope="project"
          projectId={props.entityId}
          secretKey={shownKey.secretKey}
          role={shownKey.role}
          baseUrl={baseUrl}
        />
      );
    }
    return (
      <ApiKeyCreateDialogContent
        type="detail"
        scope="organization"
        secretKey={shownKey.secretKey}
        role={shownKey.role}
        baseUrl={baseUrl}
      />
    );
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="secondary">
          <PlusIcon
            size="base"
            __rawClassName="mr-1.5 -ml-0.5"
            aria-hidden="true"
          />
          Create new API keys
        </Button>
      </DialogTrigger>
      {dialogContent()}
    </Dialog>
  );
}

/** useRoleDisabledReason explains which roles the session can't grant on the key's resource. */
function useRoleDisabledReason(
  scope: ApiKeyScope,
  entityId: string,
): (role: SystemRole) => string | undefined {
  const { data: session } = useSession();
  const ctx = authorizationContext(session);
  const resource = apiKeyResource(scope, entityId);
  return (role) => apiKeyRoleDisabledReason({ ctx, role, resource });
}

/** authorizationContext is the session's principal and policies, if signed in. */
function authorizationContext(
  session: Session | null,
): AuthorizationContext | undefined {
  if (!session?.principal) return undefined;
  return { principal: session.principal, policies: session.policies };
}

/** apiKeyResource is the org or project a key of the scope is issued on. */
function apiKeyResource(scope: ApiKeyScope, entityId: string): ApiKeyResource {
  if (scope === "project") return { projectId: entityId };
  return { orgId: entityId };
}

/** keyForEntity returns the created key when it belongs to entityId. */
function keyForEntity(
  createdKey: CreatedKey | null,
  entityId: string,
): CreatedKey | null {
  if (createdKey?.entityId !== entityId) return null;
  return createdKey;
}

/** CreatedKey is a new key's secret and chosen role, kept with the entity it was created for. */
type CreatedKey = {
  entityId: string;
  secretKey: string;
  role: ApiKeyCreateValues["role"];
};
