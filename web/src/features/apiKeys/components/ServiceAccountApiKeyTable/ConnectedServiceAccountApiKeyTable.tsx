import { useCallback, useMemo, useState } from "react";

import { type FilterState, type OrderByState } from "@langfuse/shared";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import useSessionStorage from "@/src/components/useSessionStorage";
import { ApiKeysEmptyState } from "@/src/features/apiKeys/components/ApiKeysEmptyState/ApiKeysEmptyState";
import {
  ApiKeyNameDialogController,
  type ApiKeyTarget,
} from "@/src/features/apiKeys/components/ApiKeyNameDialogController";
import { canChangeServiceApiKey } from "@/src/features/apiKeys/fns/canChangeServiceApiKey";
import { useSessionAuthorizationContext } from "@/src/features/apiKeys/hooks/useSessionAuthorizationContext";
import { apiKeyPermissionPopupDisplay } from "@/src/features/apiKeys/fns/apiKeyPermissionPopupDisplay";
import { apiKeyResourceKinds } from "@/src/features/apiKeys/fns/apiKeyResourceKinds";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { RolePermissionPopup } from "@/src/features/rbac/components/RolePermissionPopup";
import { api, reportNonTrpcError } from "@/src/utils/api";
import { type RouterOutput } from "@/src/utils/types";
import {
  ServiceAccountApiKeyTable,
  type ServiceAccountApiKeyRow,
  type ViewedPermissions,
} from "./ServiceAccountApiKeyTable";

const sortableColumns = ["name", "createdAt", "expiresAt"] as const;

const serviceAccountScopes: ("ORGANIZATION" | "PROJECT")[] = [
  "ORGANIZATION",
  "PROJECT",
];

/** ConnectedServiceAccountApiKeyTable loads, filters, renames and deletes the service account API keys the viewer may see */
export function ConnectedServiceAccountApiKeyTable({
  orgId,
  orgName,
  filter,
  searchQuery,
}: {
  orgId: string;
  orgName: string;
  filter: FilterState;
  searchQuery: string | null;
}) {
  const capture = usePostHogClientCapture();
  const utils = api.useUtils();
  const [orderBy, setOrderBy] = useState<OrderByState>(null);
  const pagination = usePagination(
    orgId,
    `${searchQuery}\0${JSON.stringify(filter)}`,
  );
  const [viewedPermissions, setViewedPermissions] =
    useState<ViewedPermissions | null>(null);

  const apiKeys = api.apiKeys.list.useQuery({
    orgId,
    scopes: serviceAccountScopes,
    filter,
    searchQuery,
    orderBy: toListOrderBy(orderBy),
    page: pagination.state.pageIndex,
    limit: pagination.state.pageSize,
  });
  const tableData = useTableData(apiKeys, orgId, orgName);

  const deleteApiKey = api.apiKeys.delete.useMutation({
    onSuccess: () => utils.apiKeys.invalidate(),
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
                emptyState={
                  <ServiceAccountApiKeysEmptyState
                    isFiltered={isFiltered(searchQuery, filter)}
                  />
                }
                orderBy={orderBy}
                setOrderBy={setOrderBy}
                pagination={{
                  mode: "offset",
                  totalCount: apiKeys.data?.totalCount ?? null,
                  state: pagination.state,
                  onChange: pagination.onChange,
                }}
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
      <RolePermissionPopup
        open={viewedPermissions !== null}
        onOpenChange={(open) => {
          if (!open) setViewedPermissions(null);
        }}
        role={viewedPermissions?.role ?? null}
        display={(role) =>
          apiKeyPermissionPopupDisplay(role, viewedScope(viewedPermissions))
        }
        resourceKinds={apiKeyResourceKinds(viewedScope(viewedPermissions))}
      />
    </>
  );
}

/** ServiceAccountApiKeysEmptyState is the placeholder card for an empty or filtered-out list */
function ServiceAccountApiKeysEmptyState({
  isFiltered,
}: {
  isFiltered: boolean;
}) {
  if (isFiltered) {
    return (
      <ApiKeysEmptyState
        title="No matching API keys"
        description="No service account API keys match the current search or filters."
      />
    );
  }
  return (
    <ApiKeysEmptyState
      title="No service account API keys"
      description="Create one for services and integrations, scoped to the organization or a project."
    />
  );
}

/** usePagination keeps the page size per organization and returns to the first page when the filter changes */
function usePagination(orgId: string, filterKey: string) {
  const [pageSize, setPageSize] = useSessionStorage(
    `serviceAccountApiKeys_${orgId}_pageSize`,
    10,
  );
  const [pageIndex, setPageIndex] = useState(0);
  const [pageIndexFilterKey, setPageIndexFilterKey] = useState(filterKey);
  if (pageIndexFilterKey !== filterKey) {
    setPageIndexFilterKey(filterKey);
    setPageIndex(0);
  }

  return {
    state: { pageIndex, pageSize },
    onChange: (state: { pageIndex: number; pageSize: number }) => {
      setPageIndex(state.pageIndex);
      setPageSize(state.pageSize);
    },
  };
}

/** useTableData maps the list query onto the table's rows, marking those the viewer may change */
function useTableData(apiKeys: ListQuery, orgId: string, orgName: string) {
  const ctx = useSessionAuthorizationContext();
  return useMemo<AsyncTableData<ServiceAccountApiKeyRow[]>>(() => {
    if (apiKeys.isError) {
      return { status: "error", error: "Failed to load API keys" };
    }
    if (!apiKeys.data) return { status: "loading" };
    return {
      status: "success",
      data: apiKeys.data.apiKeys.map((apiKey) =>
        toRow(apiKey, { ctx, orgId, orgName }),
      ),
    };
  }, [apiKeys.data, apiKeys.isError, ctx, orgId, orgName]);
}

/** toListOrderBy keeps a sort on a column the list can sort by */
function toListOrderBy(orderBy: OrderByState) {
  if (!orderBy || !isSortableColumn(orderBy.column)) return null;
  return { column: orderBy.column, order: orderBy.order };
}

/** isSortableColumn reports whether the list can sort by the column */
function isSortableColumn(column: string): column is SortableColumn {
  return sortableColumns.some((sortable) => sortable === column);
}

/** toRow maps a listed key onto a table row */
function toRow(
  apiKey: ListedApiKey,
  {
    ctx,
    orgId,
    orgName,
  }: {
    ctx: AuthorizationContext | undefined;
    orgId: string;
    orgName: string;
  },
): ServiceAccountApiKeyRow {
  return {
    id: apiKey.id,
    name: apiKey.name,
    role: apiKey.role,
    resource: toResource(apiKey, orgName),
    expiresAt: apiKey.expiresAt,
    createdAt: apiKey.createdAt,
    createdBy: toCreator(apiKey),
    canWrite: canChangeServiceApiKey({
      ctx,
      orgId,
      projectId: apiKey.project?.id ?? null,
    }),
  };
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
  return { type: "organization", name: orgName };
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

/** isFiltered reports whether a search or filter narrows the list */
function isFiltered(searchQuery: string | null, filter: FilterState) {
  return Boolean(searchQuery?.trim()) || filter.length > 0;
}

/** viewedScope is the scope whose permissions the popup lists */
function viewedScope(
  permissions: ViewedPermissions | null,
): ViewedPermissions["scope"] {
  return permissions?.scope ?? "organization";
}

type ListedApiKey = RouterOutput["apiKeys"]["list"]["apiKeys"][number];

/** ListQuery is the part of the list query the table reads */
type ListQuery = {
  data?: RouterOutput["apiKeys"]["list"];
  isError: boolean;
};

type SortableColumn = (typeof sortableColumns)[number];
