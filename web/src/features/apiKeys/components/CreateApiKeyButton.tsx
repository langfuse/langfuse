/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import type React from "react";
import { useState } from "react";
import { PlusIcon } from "@langfuse/icons";
import { type Session } from "next-auth";
import { useSession } from "next-auth/react";
import { type SystemRole } from "@langfuse/shared/src/db";

import { Button } from "@/src/components/ui/button";
import { Dialog, DialogTrigger } from "@/src/components/ui/dialog";
import {
  ApiKeyCreateDialogContent,
  type ApiKeyCreateValues,
} from "@/src/features/apiKeys/components/ApiKeyCreateDialogContent";
import {
  apiKeyResourceOptions,
  type ApiKeyResourceOptions,
} from "@/src/features/apiKeys/fns/apiKeyResourceOptions";
import { defaultApiKeyResource } from "@/src/features/apiKeys/fns/defaultApiKeyResource";
import {
  apiKeyRoleDisabledReason,
  type ApiKeyResource,
} from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";
import { useCreateApiKey } from "@/src/features/apiKeys/hooks/useCreateApiKey";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { useLangfuseBaseUrl } from "@/src/features/public-api/hooks/useLangfuseEnvCode";

/** CreateApiKeyButton opens the create dialog for a service key on the org or one of its projects, preselecting defaultResource. */
export function CreateApiKeyButton({
  orgId,
  defaultResource,
}: {
  orgId: string;
  defaultResource: ApiKeyResource;
}) {
  const { ctx, resources } = useResourceOptions(orgId);
  const initialResource = defaultApiKeyResource(
    resources,
    defaultResource,
  )?.resource;

  if (!initialResource) return <NewKeyButton disabled />;
  return (
    <CreateApiKeyDialog
      orgId={orgId}
      ctx={ctx}
      resources={resources}
      initialResource={initialResource}
    />
  );
}

/** CreateApiKeyDialog owns the dialog's open state and the key it created. */
function CreateApiKeyDialog({
  orgId,
  ctx,
  resources,
  initialResource,
}: {
  orgId: string;
  ctx: AuthorizationContext | undefined;
  resources: ApiKeyResourceOptions;
  initialResource: ApiKeyResource;
}) {
  const [open, setOpen] = useState(false);
  // Kept with the org it was created in, so a creation that resolves after
  // switching orgs never shows under the new one.
  const [createdKey, setCreatedKey] = useState<CreatedKey | null>(null);
  const shownKey = keyForOrg(createdKey, orgId);
  const baseUrl = useLangfuseBaseUrl();

  const { createApiKey, isPending, errors, clearErrors, handleDialogDismiss } =
    useCreateApiKey({
      orgId,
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

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <NewKeyButton />
      </DialogTrigger>
      <CreateDialogContent
        shownKey={shownKey}
        baseUrl={baseUrl}
        resources={resources}
        initialResource={initialResource}
        onSubmit={createApiKey}
        isPending={isPending}
        errors={errors}
        onClearErrors={clearErrors}
        roleDisabledReason={(role, resource) =>
          apiKeyRoleDisabledReason({ ctx, role, resource })
        }
      />
    </Dialog>
  );
}

/** NewKeyButton is the trigger that opens the create dialog. */
function NewKeyButton(props: React.ComponentProps<typeof Button>) {
  return (
    <Button variant="secondary" {...props}>
      <PlusIcon
        size="base"
        __rawClassName="mr-1.5 -ml-0.5"
        aria-hidden="true"
      />
      Create new API keys
    </Button>
  );
}

/** CreateDialogContent shows the form until a key is created, then the new key's details. */
function CreateDialogContent({
  shownKey,
  baseUrl,
  resources,
  initialResource,
  onSubmit,
  isPending,
  errors,
  onClearErrors,
  roleDisabledReason,
}: {
  shownKey: CreatedKey | null;
  baseUrl: string;
  resources: ApiKeyResourceOptions;
  initialResource: ApiKeyResource;
  onSubmit: (values: ApiKeyCreateValues) => void;
  isPending: boolean;
  errors: ReturnType<typeof useCreateApiKey>["errors"];
  onClearErrors: () => void;
  roleDisabledReason: (
    role: SystemRole,
    resource: ApiKeyResource,
  ) => string | undefined;
}) {
  if (shownKey)
    return <CreatedKeyContent created={shownKey} baseUrl={baseUrl} />;
  return (
    <ApiKeyCreateDialogContent
      type="form"
      resources={resources}
      defaultResource={initialResource}
      onSubmit={onSubmit}
      isPending={isPending}
      expirationError={errors.expirationError}
      nameError={errors.nameError}
      formError={errors.formError}
      onClearErrors={onClearErrors}
      roleDisabledReason={roleDisabledReason}
    />
  );
}

/** CreatedKeyContent shows the new key's secret with setup for the resource it was issued on. */
function CreatedKeyContent({
  created,
  baseUrl,
}: {
  created: CreatedKey;
  baseUrl: string;
}) {
  if ("projectId" in created.resource) {
    return (
      <ApiKeyCreateDialogContent
        type="detail"
        scope="project"
        projectId={created.resource.projectId}
        secretKey={created.secretKey}
        role={created.role}
        baseUrl={baseUrl}
      />
    );
  }
  return (
    <ApiKeyCreateDialogContent
      type="detail"
      scope="organization"
      secretKey={created.secretKey}
      role={created.role}
      baseUrl={baseUrl}
    />
  );
}

/** useResourceOptions lists the session org's resources a key can be issued on. */
function useResourceOptions(orgId: string): {
  ctx: AuthorizationContext | undefined;
  resources: ApiKeyResourceOptions;
} {
  const { data: session } = useSession();
  const ctx = authorizationContext(session);
  const hasAdminApi = useHasEntitlement("admin-api");
  const org = session?.user?.organizations.find((o) => o.id === orgId);
  const resources = apiKeyResourceOptions({
    ctx,
    org: org ?? { id: orgId, name: "Organization", projects: [] },
    hasAdminApi,
  });
  return { ctx, resources };
}

/** authorizationContext is the session's principal and policies, if signed in. */
function authorizationContext(
  session: Session | null,
): AuthorizationContext | undefined {
  if (!session?.principal) return undefined;
  return { principal: session.principal, policies: session.policies };
}

/** keyForOrg returns the created key when it belongs to orgId. */
function keyForOrg(
  createdKey: CreatedKey | null,
  orgId: string,
): CreatedKey | null {
  if (createdKey?.orgId !== orgId) return null;
  return createdKey;
}

/** CreatedKey is a new key's secret, resource and role, kept with the org it was created in. */
type CreatedKey = {
  orgId: string;
  resource: ApiKeyResource;
  secretKey: string;
  role: SystemRole;
};
