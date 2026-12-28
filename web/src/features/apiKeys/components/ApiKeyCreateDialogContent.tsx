/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import React, { useState } from "react";
import { ArrowUpRight } from "@langfuse/icons";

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
import { ApiKeyDetailContent } from "@/src/features/apiKeys/components/ApiKeyDetailContent";
import { FUTURE_EXPIRATION_ERROR } from "@/src/features/public-api/constants/apiKeyCreateErrors";
import { apiKeyPermissionPopupDisplay } from "@/src/features/apiKeys/fns/apiKeyPermissionPopupDisplay";
import { apiKeyResourceKinds } from "@/src/features/apiKeys/fns/apiKeyResourceKinds";
import { apiKeyRoleDisplay } from "@/src/features/apiKeys/fns/apiKeyRoleDisplay";
import { apiKeyRoleGrowthNote } from "@/src/features/apiKey/constants/apiKeyRoleGrowthNote";
import { apiKeyRolesOfferedForScope } from "@/src/features/apiKeys/fns/apiKeyRolesOfferedForScope";
import { ApiKeyPermissionCount } from "@/src/features/apiKeys/components/ApiKeyPermissionCount";
import { type PermissionLimit } from "@/src/features/rbac/components/RolePermissionList";
import { RolePermissionPopup } from "@/src/features/rbac/components/RolePermissionPopup";
import { RoleSelectItem } from "@/src/features/rbac/components/RoleSelectItem";
import { ApiKeyResourceSelect } from "@/src/features/apiKeys/components/ApiKeyResourceSelect";
import { CustomPermissionsSelectItem } from "@/src/features/apiKeys/components/CustomPermissionsSelectItem";
import { type ApiKeyResourceOptions } from "@/src/features/apiKeys/fns/apiKeyResourceOptions";
import { type ApiKeyResource } from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";

const DEFAULT_ROLE: SystemRole = "MEMBER";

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
  resources,
  defaultResource,
  onSubmit,
  isPending,
  expirationError,
  nameError,
  formError,
  onClearErrors,
  roleDisabledReason,
  permissionLimit,
}: Extract<ApiKeyCreateDialogContentProps, { type: "form" }>) {
  const [resource, setResource] = useState<ApiKeyResource>(defaultResource);
  const scope = resourceScope(resource);
  const roles = apiKeyRolesOfferedForScope(scope);
  const resourceKinds = apiKeyResourceKinds(scope);

  const [name, setName] = useState("");
  const [role, setRole] = useState<SystemRole>(() =>
    roleAvailableFor(DEFAULT_ROLE, defaultResource, roleDisabledReason),
  );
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
    roleDisabledReason?.(role, resource) !== undefined ||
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

  const handleResourceChange = (value: ApiKeyResource) => {
    setResource(value);
    setRole(roleAvailableFor(role, value, roleDisabledReason));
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
    onSubmit({ resource, name: name.trim(), role, expiresAt });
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

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="apiKeyResource">Resources</Label>
            <ApiKeyResourceSelect
              id="apiKeyResource"
              options={resources}
              value={resource}
              onChange={handleResourceChange}
            />
          </div>

          <ApiKeyExpirationInput
            id="apiKeyExpiry"
            expiryPreset={expiryPreset}
            customExpiry={customExpiry}
            error={activeExpirationError}
            onExpiryPresetChange={handleExpiryPresetChange}
            onCustomExpiryChange={handleCustomExpiryChange}
          />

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
                    disabledReason={roleDisabledReason?.(r, resource)}
                    showIcon
                    onViewPermissions={openPermissions}
                  />
                ))}
                <CustomPermissionsSelectItem />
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

          <FormError message={formError} announce />
        </div>

        <RolePermissionPopup
          open={permissionsOpen}
          onOpenChange={setPermissionsOpen}
          role={permissionsRole}
          display={(target) => apiKeyPermissionPopupDisplay(target, scope)}
          resourceKinds={resourceKinds}
          limit={permissionLimit}
        />
      </DialogBody>
      <DialogFooter>
        <Button onClick={submit} loading={isPending} disabled={submitDisabled}>
          Create API key
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

/** resourceScope is the key scope a resource issues: a project key or an organization key. */
function resourceScope(resource: ApiKeyResource): "project" | "organization" {
  if ("projectId" in resource) return "project";
  return "organization";
}

/** roleAvailableFor keeps the role when the resource offers and allows it, else falls back to the default or first allowed role */
function roleAvailableFor(
  role: SystemRole,
  resource: ApiKeyResource,
  roleDisabledReason: RoleDisabledReason | undefined,
): SystemRole {
  const allowed = apiKeyRolesOfferedForScope(resourceScope(resource)).filter(
    (offered) => roleDisabledReason?.(offered, resource) === undefined,
  );
  if (allowed.includes(role)) return role;
  if (allowed.includes(DEFAULT_ROLE)) return DEFAULT_ROLE;
  return allowed[0] ?? DEFAULT_ROLE;
}

/** ApiKeyCreateValues is the resolved create-form payload the button forwards to the create mutation. */
export type ApiKeyCreateValues = {
  resource: ApiKeyResource;
  name: string;
  role: SystemRole;
  expiresAt: Date | null;
};

export type ApiKeyCreateDialogContentProps =
  | {
      type: "form";
      /** resources are the org and projects the key can be issued on. */
      resources: ApiKeyResourceOptions;
      defaultResource: ApiKeyResource;
      onSubmit: (values: ApiKeyCreateValues) => void;
      isPending?: boolean;
      expirationError?: string | null;
      nameError?: string | null;
      formError?: string | null;
      onClearErrors?: () => void;
      /** roleDisabledReason makes a role unselectable and explains why. */
      roleDisabledReason?: RoleDisabledReason;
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

/** RoleDisabledReason explains why a role can't be issued on a resource, or is undefined when it can */
type RoleDisabledReason = (
  role: SystemRole,
  resource: ApiKeyResource,
) => string | undefined;
