import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { keepPreviousData } from "@tanstack/react-query";

import { type SystemRole } from "@langfuse/shared/src/db";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SEPARATE_GATEWAY_API_KEYS } from "@/src/features/ai-gateway/fns/separateGatewayApiKeys";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { default as useIsFeatureEnabled } from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { filterApiKeysByName } from "@/src/features/public-api/components/ApiKeySettingsTable/fns/filterApiKeysByName";
import { apiKeyPermissionPopupDisplay } from "@/src/features/apiKey/fns/apiKeyPermissionPopupDisplay";
import { apiKeyResourceKinds } from "@/src/features/apiKey/fns/apiKeyResourceKinds";
import { RolePermissionPopup } from "@/src/features/rbac/components/RolePermissionPopup";
import { api, reportNonTrpcError } from "@/src/utils/api";
import {
  ApiKeySettingsTable,
  type ApiKeySettingsTableRow,
} from "./ApiKeySettingsTable";

type ApiKeyScope = "project" | "organization";

export function ConnectedApiKeySettingsTable({
  entityId,
  scope,
  hasWriteAccess,
}: {
  entityId: string;
  scope: ApiKeyScope;
  hasWriteAccess: boolean;
}) {
  const capture = usePostHogClientCapture();
  const utils = api.useUtils();

  const [searchQuery, setSearchQuery] = useState("");
  const [includeGatewayKeys, setIncludeGatewayKeys] = useState(false);
  const isAiGatewayEnabled = useIsFeatureEnabled("aiGateway", {
    organizationId: scope === "organization" ? entityId : undefined,
  });
  const showGatewayKeyFilter =
    SEPARATE_GATEWAY_API_KEYS && scope === "organization" && isAiGatewayEnabled;
  const tableData = useApiKeySettingsTableData({
    entityId,
    scope,
    includeGatewayKeys,
    searchQuery,
  });
  const noResultsMessage =
    searchQuery.trim().length > 0
      ? "No API keys match the current search."
      : "None";

  const deleteProjectApiKey = api.projectApiKeys.delete.useMutation({
    onSuccess: () => utils.projectApiKeys.invalidate(),
  });
  const deleteOrganizationApiKey = api.organizationApiKeys.delete.useMutation({
    onSuccess: () => utils.organizationApiKeys.invalidate(),
  });

  const deleteApiKey =
    scope === "project" ? deleteProjectApiKey : deleteOrganizationApiKey;

  const setProjectApiKeyDisabled = api.projectApiKeys.setDisabled.useMutation({
    onSuccess: () => utils.projectApiKeys.invalidate(),
  });
  const setOrganizationApiKeyDisabled =
    api.organizationApiKeys.setDisabled.useMutation({
      onSuccess: () => utils.organizationApiKeys.invalidate(),
    });

  const setApiKeyDisabled =
    scope === "project"
      ? setProjectApiKeyDisabled
      : setOrganizationApiKeyDisabled;

  const permissionsPopup = usePermissionsPopup(scope);

  return (
    <>
      <ConnectedApiKeyNameDialogController entityId={entityId} scope={scope}>
        {({ openDialog: openEditNameDialog }) => (
          <ConfirmationDialogController<ApiKeySettingsTableRow>
            title="Disable API key"
            text="Are you sure you want to disable this API key? All requests authenticating with this key will immediately fail until it is re-enabled."
            confirmLabel="Disable API key"
            variant="destructive"
            loading={setApiKeyDisabled.isPending}
            error={setApiKeyDisabled.error?.message}
            onAfterDismiss={setApiKeyDisabled.reset}
            onConfirm={async (apiKey) => {
              try {
                if (scope === "project") {
                  await setProjectApiKeyDisabled.mutateAsync({
                    projectId: entityId,
                    id: apiKey.id,
                    disabled: true,
                  });
                } else {
                  await setOrganizationApiKeyDisabled.mutateAsync({
                    orgId: entityId,
                    id: apiKey.id,
                    disabled: true,
                  });
                }
                capture(`${scope}_settings:api_key_disable`);
              } catch (error) {
                reportNonTrpcError(error, "api-keys");
                throw error;
              }
            }}
          >
            {({ openDialog: openDisableDialog }) => (
              <ConfirmationDialogController<ApiKeySettingsTableRow>
                title="Enable API key"
                text="Are you sure you want to re-enable this API key? Requests authenticating with this key will be accepted again."
                confirmLabel="Enable API key"
                variant="default"
                loading={setApiKeyDisabled.isPending}
                error={setApiKeyDisabled.error?.message}
                onAfterDismiss={setApiKeyDisabled.reset}
                onConfirm={async (apiKey) => {
                  try {
                    if (scope === "project") {
                      await setProjectApiKeyDisabled.mutateAsync({
                        projectId: entityId,
                        id: apiKey.id,
                        disabled: false,
                      });
                    } else {
                      await setOrganizationApiKeyDisabled.mutateAsync({
                        orgId: entityId,
                        id: apiKey.id,
                        disabled: false,
                      });
                    }
                    capture(`${scope}_settings:api_key_enable`);
                  } catch (error) {
                    reportNonTrpcError(error, "api-keys");
                    throw error;
                  }
                }}
              >
                {({ openDialog: openEnableDialog }) => (
                  <ConfirmationDialogController<{ id: string }>
                    title="Delete API key"
                    text="Are you sure you want to delete this API key? This action cannot be undone."
                    confirmLabel="Permanently delete"
                    variant="destructive"
                    loading={deleteApiKey.isPending}
                    error={deleteApiKey.error?.message}
                    onAfterDismiss={deleteApiKey.reset}
                    onConfirm={async (apiKey) => {
                      try {
                        if (scope === "project") {
                          await deleteProjectApiKey.mutateAsync({
                            projectId: entityId,
                            id: apiKey.id,
                          });
                        } else {
                          await deleteOrganizationApiKey.mutateAsync({
                            orgId: entityId,
                            id: apiKey.id,
                          });
                        }
                        capture(`${scope}_settings:api_key_delete`);
                      } catch (error) {
                        reportNonTrpcError(error, "api-keys");
                        throw error;
                      }
                    }}
                  >
                    {({ openDialog: openDeleteDialog }) => (
                      <ApiKeySettingsTable
                        search={{
                          value: searchQuery,
                          onChange: setSearchQuery,
                        }}
                        gatewayKeyFilter={
                          showGatewayKeyFilter
                            ? {
                                includeGatewayKeys,
                                onIncludeGatewayKeysChange:
                                  setIncludeGatewayKeys,
                              }
                            : undefined
                        }
                        data={tableData}
                        editNameAction={{
                          hasAccess: hasWriteAccess,
                          onClick: openEditNameDialog,
                        }}
                        permissionsAction={permissionsPopup.action}
                        hasWriteAccess={hasWriteAccess}
                        onToggleDisabled={(apiKey) =>
                          apiKey.disabledAt != null
                            ? openEnableDialog(apiKey)
                            : openDisableDialog(apiKey)
                        }
                        onDelete={openDeleteDialog}
                        noResultsMessage={noResultsMessage}
                      />
                    )}
                  </ConfirmationDialogController>
                )}
              </ConfirmationDialogController>
            )}
          </ConfirmationDialogController>
        )}
      </ConnectedApiKeyNameDialogController>
      <RolePermissionPopup
        open={permissionsPopup.open}
        onOpenChange={permissionsPopup.setOpen}
        role={permissionsPopup.role}
        display={(role) => apiKeyPermissionPopupDisplay(role, scope)}
        resourceKinds={apiKeyResourceKinds(scope)}
      />
    </>
  );
}

function ConnectedApiKeyNameDialogController({
  children,
  entityId,
  scope,
}: {
  children: (control: {
    openDialog: (apiKey: ApiKeySettingsTableRow) => void;
  }) => ReactNode;
  entityId: string;
  scope: ApiKeyScope;
}) {
  const utils = api.useUtils();
  const instance = useRef(0);
  const updateProjectApiKey = api.projectApiKeys.updateName.useMutation({
    onSuccess: () => utils.projectApiKeys.invalidate(),
  });
  const updateOrganizationApiKey =
    api.organizationApiKeys.updateName.useMutation({
      onSuccess: () => utils.organizationApiKeys.invalidate(),
    });
  const updateApiKey =
    scope === "project" ? updateProjectApiKey : updateOrganizationApiKey;

  return (
    <DialogController<ApiKeySettingsTableRow & { instance: number }>
      onBeforeClose={() => !updateApiKey.isPending}
      onDismiss={updateApiKey.reset}
      renderDialog={({ state, closeDialog }) => (
        <ApiKeyNameDialog
          key={state.instance}
          apiKey={state}
          error={updateApiKey.error?.message}
          isPending={updateApiKey.isPending}
          onSave={async (name) => {
            try {
              if (scope === "project") {
                await updateProjectApiKey.mutateAsync({
                  projectId: entityId,
                  keyId: state.id,
                  name,
                });
              } else {
                await updateOrganizationApiKey.mutateAsync({
                  orgId: entityId,
                  keyId: state.id,
                  name,
                });
              }
              closeDialog();
            } catch (error) {
              reportNonTrpcError(error, "api-keys");
            }
          }}
        />
      )}
    >
      {({ openDialog }) =>
        children({
          openDialog: (apiKey) =>
            openDialog({ ...apiKey, instance: ++instance.current }),
        })
      }
    </DialogController>
  );
}

function ApiKeyNameDialog({
  apiKey,
  error,
  isPending,
  onSave,
}: {
  apiKey: ApiKeySettingsTableRow;
  error?: string;
  isPending: boolean;
  onSave: (name: string) => Promise<void>;
}) {
  const inputId = useId();
  const [name, setName] = useState(apiKey.note ?? "");

  return (
    <Dialog
      title="Edit API key name"
      actions={[
        {
          label: "Save",
          loading: isPending,
          disabled: name === (apiKey.note ?? ""),
          onClick: () => onSave(name),
        },
      ]}
    >
      <Dialog.Body>
        <div className="grid gap-2">
          <label htmlFor={inputId} className="text-sm leading-none font-bold">
            Name
          </label>
          <Input
            id={inputId}
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={isPending}
            error={Boolean(error)}
            autoFocus
          />
        </div>
        {error ? <p className="text-destructive">{error}</p> : null}
      </Dialog.Body>
    </Dialog>
  );
}

/** usePermissionsPopup holds the permissions popup state for the table's permissions column. */
function usePermissionsPopup(scope: ApiKeyScope) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<SystemRole | null>(null);
  const action = useMemo(
    () => ({
      scope,
      onClick: (target: SystemRole) => {
        setRole(target);
        setOpen(true);
      },
    }),
    [scope],
  );

  return { open, setOpen, role, action };
}

function useApiKeySettingsTableData({
  entityId,
  scope,
  includeGatewayKeys,
  searchQuery,
}: {
  entityId: string;
  scope: ApiKeyScope;
  includeGatewayKeys: boolean;
  searchQuery: string;
}) {
  const projectApiKeys = api.projectApiKeys.byProjectId.useQuery(
    { projectId: entityId },
    { enabled: scope === "project" },
  );
  // keepPreviousData keeps the current rows visible while the gateway filter refetches.
  const organizationApiKeys = api.organizationApiKeys.byOrganizationId.useQuery(
    { orgId: entityId, includeGatewayKeys },
    { enabled: scope === "organization", placeholderData: keepPreviousData },
  );
  const apiKeys = scope === "project" ? projectApiKeys : organizationApiKeys;

  return useMemo<AsyncTableData<ApiKeySettingsTableRow[]>>(() => {
    if (apiKeys.isLoading) return { status: "loading" };
    if (apiKeys.isError) {
      return { status: "error", error: "Failed to load API keys" };
    }
    return {
      status: "success",
      data: filterApiKeysByName(apiKeys.data ?? [], searchQuery),
    };
  }, [apiKeys.data, apiKeys.isError, apiKeys.isLoading, searchQuery]);
}
