import { useCallback, useMemo, useState } from "react";

import { type FilterState } from "@langfuse/shared";
import { type Action } from "@langfuse/shared/rbac";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { apiKeysEmptyState } from "@/src/features/apiKeys/fns/apiKeysEmptyState";
import {
  ApiKeyNameDialogController,
  type ApiKeyTarget,
} from "@/src/features/apiKeys/components/ApiKeyNameDialogController";
import { ApiKeyPermissionsPopup } from "@/src/features/apiKeys/components/ApiKeyPermissionsPopup";
import { type ViewedPermissions } from "@/src/features/apiKeys/components/ApiKeyPermissionsCell";
import { useApiKeyListPage } from "@/src/features/apiKeys/hooks/useApiKeyListPage";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { type PermissionLimit } from "@/src/features/rbac/components/RolePermissionList";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { type RouterOutput } from "@/src/utils/types";
import { UserApiKeyTable, type UserApiKeyRow } from "./UserApiKeyTable";

const userScopes: "USER"[] = ["USER"];

/** ConnectedUserApiKeyTable loads, renames and deletes the user API keys the viewer may see, matching the page's search and filter */
export function ConnectedUserApiKeyTable({
  orgId,
  userId,
  searchQuery,
  filter,
}: {
  orgId: string;
  /** userId is the viewer, who may rename only their own keys. */
  userId: string | undefined;
  searchQuery: string | null;
  filter: FilterState;
}) {
  const capture = usePostHogClientCapture();
  const utils = api.useUtils();
  const { apiKeys, orderBy, setOrderBy, pagination } = useApiKeyListPage({
    orgId,
    scopes: userScopes,
    searchQuery,
    filter,
    pageSizeKey: "userApiKeys",
  });
  const tableData = useTableData(apiKeys, userId);
  const [viewedPermissions, setViewedPermissions] =
    useState<ViewedPermissions | null>(null);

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
          <ConfirmationDialogController<UserApiKeyRow>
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
                  ...userKeyTarget(apiKey, orgId),
                  id: apiKey.id,
                });
                capture("organization_settings:api_key_delete", {
                  issuedAs: "user",
                });
              } catch (error) {
                reportNonTrpcError(error, "api-keys");
                throw error;
              }
            }}
          >
            {({ openDialog: openDeleteDialog }) => (
              <UserApiKeyTable
                data={tableData}
                loadingRowCount={pagination.state.pageSize}
                tableEmptyState={userApiKeysEmptyState(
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
                onEditName={(apiKey) =>
                  openEditNameDialog({
                    ...apiKey,
                    target: userKeyTarget(apiKey, orgId),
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

/** useTableData maps the list query onto the table's rows */
function useTableData(apiKeys: ListQuery, userId: string | undefined) {
  return useMemo<AsyncTableData<UserApiKeyRow[]>>(() => {
    if (apiKeys.isError) {
      return { status: "error", error: "Failed to load API keys" };
    }
    if (!apiKeys.data) return { status: "loading" };
    return {
      status: "success",
      data: apiKeys.data.apiKeys.map((apiKey) => toRow(apiKey, userId)),
    };
  }, [apiKeys.data, apiKeys.isError, userId]);
}

/** toRow maps a listed key onto a table row */
function toRow(
  apiKey: ListedApiKey,
  userId: string | undefined,
): UserApiKeyRow {
  const isOwn = userId !== undefined && apiKey.user?.id === userId;
  return {
    id: apiKey.id,
    name: apiKey.name,
    displaySecretKey: apiKey.displaySecretKey,
    role: apiKey.role,
    owner: toOwner(apiKey),
    ownerId: apiKey.user?.id,
    isOwn,
    limit: ownerLimit(
      apiKey.effectiveActions,
      isOwn,
      apiKey.user?.name || apiKey.user?.email,
    ),
    expiresAt: apiKey.expiresAt,
    createdAt: apiKey.createdAt,
  };
}

/** toOwner names the user a listed key acts as */
function toOwner(apiKey: ListedApiKey): UserApiKeyRow["owner"] {
  const user = apiKey.user;
  if (!user) return null;
  return {
    name: user.name || user.email || "Unknown user",
    image: user.image ?? undefined,
  };
}

/** ownerLimit withholds the permissions the key's owner does not hold */
function ownerLimit(
  effectiveActions: Action[] | undefined,
  isOwn: boolean,
  ownerName: string | null | undefined,
): PermissionLimit | undefined {
  if (!effectiveActions) return undefined;
  const held = new Set<Action>(effectiveActions);
  return {
    label: limitLabel(isOwn, ownerName),
    isHeld: (permission) => held.has(permission.action),
  };
}

/** limitLabel names whose permissions cap the key */
function limitLabel(isOwn: boolean, ownerName: string | null | undefined) {
  if (isOwn) return "Limited by your permissions";
  if (!ownerName) return "Limited by the owner's permissions";
  return `Limited by ${ownerName}'s permissions`;
}

/** userKeyTarget is the scope a row's user key is renamed or deleted under */
function userKeyTarget(apiKey: UserApiKeyRow, orgId: string): ApiKeyTarget {
  if (!apiKey.ownerId) throw new Error("User API key has no owner");
  return { scope: "USER", orgId, userId: apiKey.ownerId };
}

/** userApiKeysEmptyState is the placeholder for an empty or filtered-out list */
function userApiKeysEmptyState(isFiltered: boolean) {
  if (isFiltered) {
    return apiKeysEmptyState({
      title: "No matching API keys",
      description: "No user API keys match the current search or filters.",
    });
  }
  return apiKeysEmptyState({
    title: "No user API keys",
    description:
      "Create one to call the API with your own permissions. It stops working if you leave the organization.",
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
