import { useCallback, useMemo, useState } from "react";

import { type FilterState } from "@langfuse/shared";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { apiKeysEmptyState } from "@/src/features/apiKeys/fns/apiKeysEmptyState";
import {
  ApiKeyNameDialogController,
  type ApiKeyTarget,
} from "@/src/features/apiKeys/components/ApiKeyNameDialogController";
import { ApiKeyPermissionsPopup } from "@/src/features/apiKeys/components/ApiKeyPermissionsPopup";
import { type ViewedPermissions } from "@/src/features/apiKeys/components/ApiKeyPermissionsCell";
import { canChangeServiceApiKey } from "@/src/features/apiKeys/fns/canChangeServiceApiKey";
import { useApiKeyListPage } from "@/src/features/apiKeys/hooks/useApiKeyListPage";
import { useSessionAuthorizationContext } from "@/src/features/apiKeys/hooks/useSessionAuthorizationContext";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { type RouterOutput } from "@/src/utils/types";
import {
  ServiceAccountApiKeyTable,
  type ServiceAccountApiKeyRow,
} from "./ServiceAccountApiKeyTable";

const serviceAccountScopes: ("ORGANIZATION" | "PROJECT")[] = [
  "ORGANIZATION",
  "PROJECT",
];

/** ConnectedServiceAccountApiKeyTable loads, renames and deletes the service account API keys the viewer may see that match the page's search and filter */
export function ConnectedServiceAccountApiKeyTable({
  orgId,
  orgName,
  searchQuery,
  filter,
}: {
  orgId: string;
  orgName: string;
  searchQuery: string | null;
  filter: FilterState;
}) {
  const capture = usePostHogClientCapture();
  const utils = api.useUtils();
  const [viewedPermissions, setViewedPermissions] =
    useState<ViewedPermissions | null>(null);

  const { apiKeys, orderBy, setOrderBy, pagination } = useApiKeyListPage({
    orgId,
    scopes: serviceAccountScopes,
    searchQuery,
    filter,
    pageSizeKey: "serviceAccountApiKeys",
  });
  const canChange = useCanChange(orgId);
  const tableData = useTableData(apiKeys, orgName);

  const deleteApiKey = api.apiKeys.delete.useMutation({
    onSuccess: () =>
      Promise.all([
        utils.apiKeys.invalidate(),
        utils.projectApiKeys.invalidate(),
        utils.organizationApiKeys.invalidate(),
      ]),
    onError: (error) => reportTrpcErrorWithoutToast(error, "api-keys"),
  });
  const onViewPermissions = useCallback(
    (permissions: ViewedPermissions) => setViewedPermissions(permissions),
    [],
  );

  return (
    <>
      <ApiKeyNameDialogController>
        {({ openDialog: openEditNameDialog }) => (
          <ConfirmationDialogController<ServiceAccountApiKeyRow>
            title="Delete API key"
            text="Are you sure you want to delete this API key? This action cannot be undone."
            confirmLabel="Permanently delete"
            variant="destructive"
            loading={deleteApiKey.isPending}
            error={deleteApiKey.error?.message}
            onAfterDismiss={deleteApiKey.reset}
            onConfirm={async (apiKey) => {
              try {
                await deleteApiKey.mutateAsync({
                  ...apiKeyTarget(apiKey, orgId),
                  id: apiKey.id,
                });
                capture("organization_settings:api_key_delete");
              } catch (error) {
                reportNonTrpcError(error, "api-keys");
                throw error;
              }
            }}
          >
            {({ openDialog: openDeleteDialog }) => (
              <ServiceAccountApiKeyTable
                data={tableData}
                loadingRowCount={pagination.state.pageSize}
                tableEmptyState={serviceAccountApiKeysEmptyState(
                  isFiltered(searchQuery, filter),
                )}
                orderBy={orderBy}
                setOrderBy={setOrderBy}
                pagination={{
                  mode: "offset",
                  totalCount: apiKeys.data?.totalCount ?? null,
                  state: pagination.state,
                  onChange: pagination.onChange,
                }}
                canChange={canChange}
                onEditName={(apiKey) =>
                  openEditNameDialog({
                    ...apiKey,
                    target: apiKeyTarget(apiKey, orgId),
                  })
                }
                onViewPermissions={onViewPermissions}
                onDelete={openDeleteDialog}
              />
            )}
          </ConfirmationDialogController>
        )}
      </ApiKeyNameDialogController>
      <ApiKeyPermissionsPopup
        viewed={viewedPermissions}
        onClose={() => setViewedPermissions(null)}
      />
    </>
  );
}

/** useCanChange reports whether the viewer may rename and delete a row's key, by the permission the server checks for its scope */
function useCanChange(orgId: string) {
  const ctx = useSessionAuthorizationContext();
  return useCallback(
    (apiKey: ServiceAccountApiKeyRow) =>
      canChangeServiceApiKey({ ctx, orgId, projectId: projectIdOf(apiKey) }),
    [ctx, orgId],
  );
}

/** useTableData maps the list query onto the table's rows */
function useTableData(apiKeys: ListQuery, orgName: string) {
  return useMemo<AsyncTableData<ServiceAccountApiKeyRow[]>>(() => {
    if (apiKeys.isError) {
      return { status: "error", error: "Failed to load API keys" };
    }
    if (!apiKeys.data) return { status: "loading" };
    return {
      status: "success",
      data: apiKeys.data.apiKeys.map((apiKey) => toRow(apiKey, orgName)),
    };
  }, [apiKeys.data, apiKeys.isError, orgName]);
}

/** toRow maps a listed key onto a table row */
function toRow(apiKey: ListedApiKey, orgName: string): ServiceAccountApiKeyRow {
  return {
    id: apiKey.id,
    name: apiKey.name,
    displaySecretKey: apiKey.displaySecretKey,
    role: apiKey.role,
    resource: toResource(apiKey, orgName),
    expiresAt: apiKey.expiresAt,
    createdAt: apiKey.createdAt,
    createdBy: toCreator(apiKey),
  };
}

/** projectIdOf is the project a row's key acts on, or null for an organization key */
function projectIdOf(apiKey: ServiceAccountApiKeyRow): string | null {
  if (apiKey.resource.type === "project") return apiKey.resource.id;
  return null;
}

/** toResource names the organization or project a listed key acts on */
function toResource(
  apiKey: ListedApiKey,
  orgName: string,
): ServiceAccountApiKeyRow["resource"] {
  if (apiKey.project) {
    return {
      type: "project",
      id: apiKey.project.id,
      name: apiKey.project.name,
    };
  }
  return { type: "organization", name: `${orgName} (all projects)` };
}

/** toCreator names the user or admin API key that created a listed key */
function toCreator(apiKey: ListedApiKey): ServiceAccountApiKeyRow["createdBy"] {
  const user = apiKey.createdByUser;
  if (user) {
    return {
      name: user.name || user.email || "Unknown user",
      image: user.image ?? undefined,
    };
  }
  if (apiKey.createdByApiKey) {
    return { name: apiKey.createdByApiKey.publicKey };
  }
  return null;
}

/** apiKeyTarget is the scope a row's key is renamed or deleted under */
function apiKeyTarget(
  apiKey: ServiceAccountApiKeyRow,
  orgId: string,
): ApiKeyTarget {
  if (apiKey.resource.type === "project") {
    return { scope: "PROJECT", projectId: apiKey.resource.id };
  }
  return { scope: "ORGANIZATION", orgId };
}

/** serviceAccountApiKeysEmptyState is the placeholder for an empty or filtered-out list */
function serviceAccountApiKeysEmptyState(isFiltered: boolean) {
  if (isFiltered) {
    return apiKeysEmptyState({
      title: "No matching API keys",
      description:
        "No service account API keys match the current search or filters.",
    });
  }
  return apiKeysEmptyState({
    title: "No service account API keys",
    description:
      "Create one for services and integrations, scoped to the organization or a project.",
  });
}

/** isFiltered reports whether a search or filter narrows the list */
function isFiltered(searchQuery: string | null, filter: FilterState) {
  return Boolean(searchQuery?.trim()) || filter.length > 0;
}

type ListedApiKey = RouterOutput["apiKeys"]["list"]["apiKeys"][number];

/** ListQuery is the part of the list query the table reads */
type ListQuery = {
  data?: RouterOutput["apiKeys"]["list"];
  isError: boolean;
};
