/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import React, { useState } from "react";
import { ArrowUpRight } from "@langfuse/icons";
import { useSession } from "next-auth/react";

import { type SystemRole } from "@langfuse/shared/src/db";

import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Button } from "@/src/components/ui/button";
import {
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import {
  Select,
  SelectContent,
  SelectTrigger,
} from "@/src/components/ui/select";
import { ApiKeyExpirationInput } from "@/src/features/apiKey/components/ApiKeyExpirationInput/ApiKeyExpirationInput";
import type { ApiKeyExpirationPreset } from "@/src/features/apiKey/constants/apiKeyExpirationOptions";
import { resolveApiKeyExpiration } from "@/src/features/apiKey/fns/resolveApiKeyExpiration";
import { ApiKeyDetailContent } from "@/src/features/public-api/components/ApiKeyDetailContent";
import { FUTURE_EXPIRATION_ERROR } from "@/src/features/public-api/constants/apiKeyCreateErrors";
import { apiKeyPermissionPopupDisplay } from "@/src/features/apiKey/fns/apiKeyPermissionPopupDisplay";
import { apiKeyResourceKinds } from "@/src/features/apiKey/fns/apiKeyResourceKinds";
import { apiKeyRoleDisplay } from "@/src/features/apiKey/fns/apiKeyRoleDisplay";
import { apiKeyRoleGrowthNote } from "@/src/features/apiKey/constants/apiKeyRoleGrowthNote";
import { apiKeyRolesOfferedForScope } from "@/src/features/apiKey/fns/apiKeyRolesOfferedForScope";
import { ApiKeyPermissionCount } from "@/src/features/apiKeys/components/ApiKeyPermissionCount";
import { type PermissionLimit } from "@/src/features/rbac/components/RolePermissionList";
import { RolePermissionPopup } from "@/src/features/rbac/components/RolePermissionPopup";
import { RoleSelectItem } from "@/src/features/rbac/components/RoleSelectItem";

type ApiKeyScope = "project" | "organization";

const DEFAULT_ROLE: SystemRole = "MEMBER";

/** ApiKeyCreateValues is the resolved create-form payload the button forwards to the create mutation. */
export type ApiKeyCreateValues = {
  name: string;
  role?: SystemRole;
  expiresAt: Date | null;
};

export type ApiKeyCreateDialogContentProps =
  | {
      scope: ApiKeyScope;
      type: "form";
      onSubmit: (values: ApiKeyCreateValues) => void;
      isPending?: boolean;
      expirationError?: string | null;
      nameError?: string | null;
      formError?: string | null;
      onClearErrors?: () => void;
      /** roleDisabledReason makes a role unselectable and explains why. */
      roleDisabledReason?: (role: SystemRole) => string | undefined;
      /** permissionLimit shows the roles' permissions as "N of M" under the limit. */
      permissionLimit?: PermissionLimit;
    }
  | (DistributiveOmit<
      React.ComponentProps<typeof ApiKeyDetailContent>,
      "showSetupTabs"
    > & {
      type: "detail";
    });

/** DistributiveOmit omits keys from each member of a union, keeping it discriminated. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

export function ApiKeyCreateDialogContent(
  props: ApiKeyCreateDialogContentProps,
) {
  if (props.type === "detail") {
    const { type: _type, ...detailProps } = props;

    return (
      <DialogContent>
        <DialogHeader>
          <DialogTitle>API Keys</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <ApiKeyDetailContent {...detailProps} showSetupTabs={true} />
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button>Done</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    );
  }

  return <ApiKeyCreateForm {...props} />;
}

function ApiKeyCreateForm({
  scope,
  onSubmit,
  isPending,
  expirationError,
  nameError,
  formError,
  onClearErrors,
  roleDisabledReason,
  permissionLimit,
}: Extract<ApiKeyCreateDialogContentProps, { type: "form" }>) {
  const roles = apiKeyRolesOfferedForScope(scope);
  const resourceKinds = apiKeyResourceKinds(scope);
  const { data: session } = useSession();
  const roleSelectionEnabled =
    (scope === "project"
      ? session?.environment?.apiKeyProjectRoleSelectionEnabled
      : session?.environment?.apiKeyOrgRoleSelectionEnabled) ?? false;

  const [name, setName] = useState("");
  const [role, setRole] = useState<SystemRole>(DEFAULT_ROLE);
  const [expiryPreset, setExpiryPreset] =
    useState<ApiKeyExpirationPreset>("never");
  const [customExpiry, setCustomExpiry] = useState("");
  const [localExpirationError, setLocalExpirationError] = useState<
    string | null
  >(null);
  const [roleSelectOpen, setRoleSelectOpen] = useState(false);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [permissionsRole, setPermissionsRole] = useState<SystemRole | null>(
    null,
  );

  const submitDisabled =
    name.trim() === "" ||
    (expiryPreset === "custom" && customExpiry.trim() === "");
  const activeExpirationError = localExpirationError ?? expirationError ?? null;

  const openPermissions = (target: SystemRole) => {
    setRoleSelectOpen(false);
    setPermissionsRole(target);
    setPermissionsOpen(true);
  };

  const handleNameChange = (value: string) => {
    setName(value);
    onClearErrors?.();
  };

  const handleExpiryPresetChange = (value: ApiKeyExpirationPreset) => {
    setExpiryPreset(value);
    setLocalExpirationError(null);
    onClearErrors?.();
  };

  const handleCustomExpiryChange = (value: string) => {
    setCustomExpiry(value);
    setLocalExpirationError(null);
    onClearErrors?.();
  };

  const submit = () => {
    if (isPending || submitDisabled) return;

    const expiresAt = resolveApiKeyExpiration(
      expiryPreset,
      customExpiry,
      new Date(),
    );
    if (expiresAt === undefined) {
      setLocalExpirationError(FUTURE_EXPIRATION_ERROR);
      return;
    }

    setLocalExpirationError(null);
    onSubmit({
      name: name.trim(),
      ...(roleSelectionEnabled ? { role } : {}),
      expiresAt,
    });
  };

  const selectedRole = apiKeyRoleDisplay(role);
  const SelectedRoleIcon = selectedRole.Icon;

  return (
    <DialogContent
      closeOnInteractionOutside={!isPending}
      onEscapeKeyDown={(event) => {
        if (isPending) event.preventDefault();
      }}
    >
      <DialogHeader>
        <DialogTitle>Create API key</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="apiKeyName">Name</Label>
            <Input
              id="apiKeyName"
              placeholder="e.g. Production server"
              value={name}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? "apiKeyName-error" : undefined}
              onChange={(e) => handleNameChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
            />
            <FormError id="apiKeyName-error" message={nameError} announce />
          </div>

          <ApiKeyExpirationInput
            id="apiKeyExpiry"
            expiryPreset={expiryPreset}
            customExpiry={customExpiry}
            error={activeExpirationError}
            onExpiryPresetChange={handleExpiryPresetChange}
            onCustomExpiryChange={handleCustomExpiryChange}
          />

          {roleSelectionEnabled && (
            <div className="flex flex-col gap-1.5">
              <Label>Permissions</Label>
              <Select
                open={roleSelectOpen}
                onOpenChange={setRoleSelectOpen}
                value={role}
                onValueChange={(value) => {
                  setRole(value as SystemRole);
                  onClearErrors?.();
                }}
              >
                <SelectTrigger className="h-auto" disableValueLineClamp>
                  <div className="flex items-start gap-2 text-left">
                    <SelectedRoleIcon size="base" __rawClassName="mt-1" />
                    <div className="flex flex-col">
                      <span className="font-bold">{selectedRole.name}</span>
                      <span className="text-muted-foreground text-xs">
                        {selectedRole.description}
                      </span>
                    </div>
                  </div>
                </SelectTrigger>
                <SelectContent className="w-(--radix-select-trigger-width)">
                  {roles.map((r) => (
                    <RoleSelectItem
                      key={r}
                      role={r}
                      display={apiKeyRoleDisplay}
                      disabledReason={roleDisabledReason?.(r)}
                      showIcon
                      onViewPermissions={openPermissions}
                    />
                  ))}
                </SelectContent>
              </Select>
              <p className="text-muted-foreground ml-1 text-xs">
                {apiKeyRoleGrowthNote}{" "}
                <button
                  type="button"
                  onClick={() => {
                    setPermissionsRole(role);
                    setPermissionsOpen(true);
                  }}
                  className="hover:text-foreground"
                >
                  View{" "}
                  <span className="inline-flex items-center gap-0.5 underline">
                    <ApiKeyPermissionCount
                      role={role}
                      resourceKinds={resourceKinds}
                      limit={permissionLimit}
                    />
                    <ArrowUpRight size="sm" />
                  </span>
                </button>
              </p>
            </div>
          )}

          <FormError message={formError} announce />
        </div>

        {roleSelectionEnabled && (
          <RolePermissionPopup
            open={permissionsOpen}
            onOpenChange={setPermissionsOpen}
            role={permissionsRole}
            display={(target) => apiKeyPermissionPopupDisplay(target, scope)}
            resourceKinds={resourceKinds}
            limit={permissionLimit}
          />
        )}
      </DialogBody>
      <DialogFooter>
        <Button onClick={submit} loading={isPending} disabled={submitDisabled}>
          Create API key
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
