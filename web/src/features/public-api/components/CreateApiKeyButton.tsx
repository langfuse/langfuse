/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { Button } from "@/src/components/ui/button";
import { Dialog, DialogTrigger } from "@/src/components/ui/dialog";
import { useState } from "react";
import { PlusIcon } from "@langfuse/icons";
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
