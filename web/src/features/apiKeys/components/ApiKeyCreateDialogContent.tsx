/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import React, { useState } from "react";
import { ArrowUpRight } from "@langfuse/icons";

import { type SystemRole } from "@langfuse/shared/src/db";

import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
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

const issuedAsHelp: Record<ApiKeyIssuedAs, string> = {
  user: "Acts with your permissions and resources. Stops working if you leave the organization.",
  service: "Keeps working when people leave the organization.",
};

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
  userKeyOrgId,
}: Extract<ApiKeyCreateDialogContentProps, { type: "form" }>) {
  const [issuedAs, setIssuedAs] = useState<ApiKeyIssuedAs>(
    defaultIssuedAs(userKeyOrgId),
  );
  const [serviceResource, setServiceResource] = useState(defaultResource);
  const resource = issuedResource(issuedAs, userKeyOrgId, serviceResource);
  const scope = resourceScope(resource);
  const roles = apiKeyRolesOfferedForScope(roleScope(issuedAs, scope));
  const resourceKinds = apiKeyResourceKinds(scope);
  const limit = issuedAs === "user" ? permissionLimit : undefined;

  const [name, setName] = useState("");
  const [role, setRole] = useState<SystemRole>(() =>
    roleAvailableFor(
      DEFAULT_ROLE,
      roleScope(issuedAs, scope),
      resource,
      roleDisabledReason,
    ),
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

  const handleIssuedAsChange = (value: ApiKeyIssuedAs) => {
    setIssuedAs(value);
    const next = issuedResource(value, userKeyOrgId, serviceResource);
    setRole(
      roleAvailableFor(
        role,
        roleScope(value, resourceScope(next)),
        next,
        roleDisabledReason,
      ),
    );
    onClearErrors?.();
  };

  const handleResourceChange = (value: ApiKeyResource) => {
    setServiceResource(value);
    setRole(
      roleAvailableFor(
        role,
        roleScope(issuedAs, resourceScope(value)),
        value,
        roleDisabledReason,
      ),
    );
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
    onSubmit({ issuedAs, resource, name: name.trim(), role, expiresAt });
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
          {userKeyOrgId && (
            <IssuedAsField
              value={issuedAs}
              onChange={handleIssuedAsChange}
              serviceDisabledReason={serviceDisabledReason(defaultResource)}
            />
          )}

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

          {issuedAs === "service" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="apiKeyResource">Resources</Label>
              <ApiKeyResourceSelect
                id="apiKeyResource"
                options={resources}
                value={resource}
                onChange={handleResourceChange}
              />
            </div>
          )}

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
                    limit={limit}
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
          limit={limit}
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

/** IssuedAsField picks whether the key acts as the caller or as a service account. */
function IssuedAsField({
  value,
  onChange,
  serviceDisabledReason,
}: {
  value: ApiKeyIssuedAs;
  onChange: (value: ApiKeyIssuedAs) => void;
  serviceDisabledReason?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>Issued as</Label>
      <div className="w-fit">
        <Tabs
          value={value}
          activationMode="manual"
          onValueChange={(next) => onChange(next as ApiKeyIssuedAs)}
        >
          <Tabs.List variant="inset" size="sm">
            <Tabs.Trigger value="user" label="My user" />
            <Tabs.Trigger
              value="service"
              label="Service account"
              disabled={disabledTrigger(serviceDisabledReason)}
            />
          </Tabs.List>
        </Tabs>
      </div>
      <p className="text-muted-foreground text-xs">{issuedAsHelp[value]}</p>
    </div>
  );
}

/** defaultIssuedAs starts on a user key when one is offered. */
function defaultIssuedAs(userKeyOrgId: string | undefined): ApiKeyIssuedAs {
  if (userKeyOrgId) return "user";
  return "service";
}

/** issuedResource is the org for a user key, else the picked service resource. */
function issuedResource(
  issuedAs: ApiKeyIssuedAs,
  userKeyOrgId: string | undefined,
  serviceResource: ApiKeyResource | undefined,
): ApiKeyResource {
  if (issuedAs === "user" && userKeyOrgId) return { orgId: userKeyOrgId };
  if (serviceResource) return serviceResource;
  if (userKeyOrgId) return { orgId: userKeyOrgId };
  throw new Error("ApiKeyCreateForm needs a service resource or a user key");
}

/** resourceScope is the key scope a resource issues: a project key or an organization key. */
function resourceScope(resource: ApiKeyResource): "project" | "organization" {
  if ("projectId" in resource) return "project";
  return "organization";
}

/** roleScope is the scope whose roles a key may take: user keys get their own, narrower set */
function roleScope(
  issuedAs: ApiKeyIssuedAs,
  scope: "project" | "organization",
): "project" | "organization" | "user" {
  if (issuedAs === "user") return "user";
  return scope;
}

/** roleAvailableFor keeps the role when the scope offers it and the resource allows it, else falls back to the default or first allowed role */
function roleAvailableFor(
  role: SystemRole,
  scope: "project" | "organization" | "user",
  resource: ApiKeyResource,
  roleDisabledReason: RoleDisabledReason | undefined,
): SystemRole {
  const allowed = apiKeyRolesOfferedForScope(scope).filter(
    (offered) => roleDisabledReason?.(offered, resource) === undefined,
  );
  if (allowed.includes(role)) return role;
  if (allowed.includes(DEFAULT_ROLE)) return DEFAULT_ROLE;
  return allowed[0] ?? DEFAULT_ROLE;
}

/** serviceDisabledReason explains why no service key can be issued. */
function serviceDisabledReason(
  defaultResource: ApiKeyResource | undefined,
): string | undefined {
  if (defaultResource) return undefined;
  return "Requires project or org admin";
}

/** disabledTrigger disables a tab with its reason, if it has one. */
function disabledTrigger(reason: string | undefined) {
  if (!reason) return undefined;
  return { disabledReason: reason };
}

/** ApiKeyCreateValues is the resolved create-form payload the button forwards to the create mutation. */
export type ApiKeyCreateValues = {
  issuedAs: ApiKeyIssuedAs;
  /** resource is the org for a user key, else the org or project the service key acts on. */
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
      /** defaultResource is the preselected service key resource; without one, service keys can't be issued. */
      defaultResource?: ApiKeyResource;
      /** userKeyOrgId offers issuing the key as the caller's own user key in this org. */
      userKeyOrgId?: string;
      onSubmit: (values: ApiKeyCreateValues) => void;
      isPending?: boolean;
      expirationError?: string | null;
      nameError?: string | null;
      formError?: string | null;
      onClearErrors?: () => void;
      /** roleDisabledReason makes a role unselectable and explains why. */
      roleDisabledReason?: RoleDisabledReason;
      /** permissionLimit shows a user key's permissions as "N of M" under the limit. */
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

/** ApiKeyIssuedAs is whether a key acts as the caller's user or as a service account. */
export type ApiKeyIssuedAs = "user" | "service";

/** RoleDisabledReason explains why a role can't be issued on a resource, or is undefined when it can */
type RoleDisabledReason = (
  role: SystemRole,
  resource: ApiKeyResource,
) => string | undefined;
