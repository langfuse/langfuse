import { type ReactNode, useState } from "react";
import type { OrderByState } from "@langfuse/shared";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { usePaginationState } from "@/src/hooks/usePaginationState";
import { useOrderByState } from "@/src/features/orderBy/hooks/useOrderByState";
import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { useGatewayApiKeysTableData } from "@/src/features/ai-gateway/hooks/useGatewayApiKeysTableData";
import { useGatewayEntityFilter } from "@/src/features/ai-gateway/hooks/useGatewayEntityFilter";
import { useGatewayIngestionNavProjectId } from "@/src/features/ai-gateway/hooks/useGatewayIngestionNavProjectId";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { useQueryOrganization } from "@/src/features/organizations/hooks";
import { api } from "@/src/utils/api";
import { EditGatewayApiKeyDialogController } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/EditGatewayApiKeyDialogController/EditGatewayApiKeyDialogController";
import { GatewayResetBudgetDialogController } from "@/src/features/ai-gateway/components/GatewayResetBudgetDialogController/GatewayResetBudgetDialogController";
import { type GatewayApiKey, GatewayApiKeysTable } from "./GatewayApiKeysTable";

export function ConnectedGatewayApiKeysTable({
  organizationId,
  description,
  emptyState,
  onCreateKey,
}: {
  organizationId: string;
  /** Shown above the table; the no-keys placeholder explains keys itself. */
  description: ReactNode;
  /** Replaces the whole table, search included, while there are no keys. */
  emptyState?: ReactNode;
  /** The dialog must live above this table: the empty state unmounts once the key exists. */
  onCreateKey: () => void;
}) {
  const [paginationState, setPaginationState] = usePaginationState(0, 10, {
    page: "pageIndex",
    limit: "pageSize",
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [userIds, setUserIds] = useState<string[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [orderBy, setOrderBy] = useOrderByState();
  const { canManageGateway } = useGatewaySettingsAccess(organizationId);
  const hasGroupsEntitlement = useHasEntitlement(GATEWAY_GROUPS_ENTITLEMENT);
  const { apiKeysQuery, rows, lastUsed, spend } = useGatewayApiKeysTableData({
    organizationId,
    searchQuery,
    userIds,
    groupIds,
    orderBy,
    pageIndex: paginationState.pageIndex,
    pageSize: paginationState.pageSize,
  });
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const revoke = api.aiGateway.revokeApiKey.useMutation();
  const organization = useQueryOrganization();
  const ingestionProjectId = useGatewayIngestionNavProjectId(organization);

  const hasFilters =
    searchQuery.trim().length > 0 || userIds.length > 0 || groupIds.length > 0;
  const hasNoKeys = !hasFilters && apiKeysQuery.data?.totalCount === 0;

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setPaginationState({ ...paginationState, pageIndex: 0 });
  };

  const handleUserIdsChange = (value: string[]) => {
    setUserIds(value);
    setPaginationState({ ...paginationState, pageIndex: 0 });
  };

  const handleGroupIdsChange = (value: string[]) => {
    setGroupIds(value);
    setPaginationState({ ...paginationState, pageIndex: 0 });
  };

  const showGroupFilter = canManageGateway && hasGroupsEntitlement;
  const userFilter = useGatewayEntityFilter({
    organizationId,
    kind: "users",
    enabled: canManageGateway && !hasNoKeys,
    value: userIds,
    onChange: handleUserIdsChange,
  });
  const groupFilter = useGatewayEntityFilter({
    organizationId,
    kind: "groups",
    enabled: showGroupFilter && !hasNoKeys,
    value: groupIds,
    onChange: handleGroupIdsChange,
  });

  const handleOrderByChange = (value: OrderByState) => {
    setOrderBy(value);
    setPaginationState({ ...paginationState, pageIndex: 0 });
  };

  if (apiKeysQuery.isError) {
    return (
      <Banner
        variant="error"
        title="Gateway keys could not be loaded"
        actions={[{ text: "Retry", onClick: () => apiKeysQuery.refetch() }]}
      >
        Retry to manage keys for this organization.
      </Banner>
    );
  }

  if (hasNoKeys && emptyState !== undefined) return emptyState;

  return (
    <ConfirmationDialogController<GatewayApiKey>
      title="Revoke gateway key"
      text="Requests using this key will immediately be rejected. This action cannot be undone."
      confirmLabel="Revoke key"
      variant="destructive"
      loading={revoke.isPending}
      error={revoke.error?.message}
      onAfterDismiss={revoke.reset}
      onConfirm={async (apiKey) => {
        await revoke.mutateAsync({
          orgId: organizationId,
          id: apiKey.apiKey.id,
          ...gatewayKeyOwner(apiKey),
        });
        capture("ai_gateway:api_key_revoked", { orgId: organizationId });
        const remainingCount = (apiKeysQuery.data?.totalCount ?? 1) - 1;
        const lastPageIndex = Math.max(
          0,
          Math.ceil(remainingCount / paginationState.pageSize) - 1,
        );
        if (paginationState.pageIndex > lastPageIndex) {
          setPaginationState({ ...paginationState, pageIndex: lastPageIndex });
        }
        await Promise.all([
          utils.aiGateway.listApiKeys.invalidate({ orgId: organizationId }),
          utils.aiGateway.getAnalyticsLabels.invalidate({
            orgId: organizationId,
          }),
          utils.aiGateway.getBudgetStatus.invalidate({
            orgId: organizationId,
          }),
        ]);
      }}
    >
      {({ openDialog: openRevokeDialog }) => (
        <GatewayResetBudgetDialogController
          organizationId={organizationId}
          surface="api_keys_page"
        >
          {({ openDialog: openResetDialog }) => (
            <EditGatewayApiKeyDialogController organizationId={organizationId}>
              {({ openDialog: openEditDialog }) => (
                <div className="flex h-full min-h-0 flex-col gap-4">
                  {hasNoKeys ? null : description}
                  <div className="flex min-h-0 flex-1 flex-col">
                    <GatewayApiKeysTable
                      data={
                        rows === undefined
                          ? { status: "loading" }
                          : { status: "success", data: rows }
                      }
                      ingestionProjectId={ingestionProjectId}
                      lastUsed={lastUsed}
                      spend={spend}
                      orderBy={orderBy}
                      setOrderBy={handleOrderByChange}
                      pagination={{
                        mode: "offset",
                        totalCount: apiKeysQuery.data?.totalCount ?? null,
                        state: paginationState,
                        onChange: setPaginationState,
                      }}
                      search={{
                        value: searchQuery,
                        onChange: handleSearchChange,
                      }}
                      userFilter={canManageGateway ? userFilter : undefined}
                      groupFilter={showGroupFilter ? groupFilter : undefined}
                      onEdit={openEditDialog}
                      onResetBudget={(row) =>
                        openResetDialog({
                          scope: "API_KEY",
                          subjectId: row.apiKey.id,
                          name: row.apiKey.note ?? row.apiKey.displaySecretKey,
                          isDefault:
                            row.spendLimit === null &&
                            row.defaultSpendLimit !== null,
                        })
                      }
                      onRevoke={openRevokeDialog}
                      onCreateKey={onCreateKey}
                    />
                  </div>
                </div>
              )}
            </EditGatewayApiKeyDialogController>
          )}
        </GatewayResetBudgetDialogController>
      )}
    </ConfirmationDialogController>
  );
}

/** gatewayKeyOwner tells how a gateway key was issued and, for user keys, the user it is bound to */
function gatewayKeyOwner(apiKey: GatewayApiKey) {
  const { userId } = apiKey.apiKey;
  if (userId === null) return { issuedAs: "serviceAccount" as const };
  return { issuedAs: "user" as const, userId };
}
