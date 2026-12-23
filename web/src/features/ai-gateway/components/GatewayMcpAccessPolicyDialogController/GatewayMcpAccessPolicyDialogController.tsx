import { useCallback, useMemo, useState, type ReactNode } from "react";

import {
  GatewayAccessPolicyDialogController,
  type GatewayAccessPolicyDialogState,
} from "@/src/features/ai-gateway/components/GatewayAccessPolicyDialogController/GatewayAccessPolicyDialogController";
import {
  GatewayMcpAccessPolicyFormDialog,
  type GatewayMcpAccessPolicyFormValues,
} from "@/src/features/ai-gateway/components/GatewayMcpAccessPolicyDialogController/components/GatewayMcpAccessPolicyFormDialog/GatewayMcpAccessPolicyFormDialog";
import { GATEWAY_DEFAULT_EVERYONE_LABEL } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { assignmentsToTargetOptions } from "@/src/features/ai-gateway/fns/assignmentsToTargetOptions";
import { targetOptionsToAssignments } from "@/src/features/ai-gateway/fns/targetOptionsToAssignments";
import type { GatewayMcpAccessPolicyRow } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

const ERROR_REPORT_SCOPE = "ai-gateway-mcp-access-policies";

export type GatewayMcpAccessPolicyDialogControllerProps = {
  organizationId: string;
  defaultPolicyId?: string | null;
  children: (control: {
    openDialog: (
      state: GatewayAccessPolicyDialogState<GatewayMcpAccessPolicyRow>,
    ) => void;
  }) => ReactNode;
};

/** Manages create, edit, and bulk "Set applies to" MCP access policy dialogs. */
export function GatewayMcpAccessPolicyDialogController({
  organizationId,
  defaultPolicyId = null,
  children,
}: GatewayMcpAccessPolicyDialogControllerProps) {
  const utils = api.useUtils();
  const invalidatePolicies = () =>
    utils.aiGateway.mcpAccessPolicies.list.invalidate({
      orgId: organizationId,
    });

  const createMutation = api.aiGateway.mcpAccessPolicies.create.useMutation({
    onError: (error) => reportTrpcErrorWithoutToast(error, ERROR_REPORT_SCOPE),
  });
  const updateMutation = api.aiGateway.mcpAccessPolicies.update.useMutation({
    onError: (error) => reportTrpcErrorWithoutToast(error, ERROR_REPORT_SCOPE),
  });
  const bulkTargetsMutation =
    api.aiGateway.mcpAccessPolicies.setAssignments.useMutation({
      onError: (error) =>
        reportTrpcErrorWithoutToast(error, ERROR_REPORT_SCOPE),
    });

  const isPending =
    createMutation.isPending ||
    updateMutation.isPending ||
    bulkTargetsMutation.isPending;

  const resetMutations = () => {
    if (createMutation.status !== "idle") createMutation.reset();
    if (updateMutation.status !== "idle") updateMutation.reset();
    if (bulkTargetsMutation.status !== "idle") bulkTargetsMutation.reset();
  };

  return (
    <GatewayAccessPolicyDialogController<GatewayMcpAccessPolicyRow>
      organizationId={organizationId}
      defaultPolicyId={defaultPolicyId}
      errorReportScope={ERROR_REPORT_SCOPE}
      isPending={isPending}
      onResetMutations={resetMutations}
      bulkTargetsMutation={bulkTargetsMutation}
      onInvalidate={invalidatePolicies}
      renderPolicyForm={({
        state,
        isOpen,
        closeDialog,
        targetPicker,
        everyoneOption,
      }) => (
        <ConnectedMcpPolicyForm
          organizationId={organizationId}
          state={state}
          isOpen={isOpen}
          closeDialog={closeDialog}
          targetPicker={targetPicker}
          everyoneOption={everyoneOption}
          createMutation={createMutation}
          updateMutation={updateMutation}
          invalidatePolicies={invalidatePolicies}
        />
      )}
    >
      {children}
    </GatewayAccessPolicyDialogController>
  );
}

const MAX_ON_DEMAND_SERVERS = 10;

function extractExplicitServerNames(patterns: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const raw of patterns) {
    const term = raw.startsWith("-") ? raw.slice(1).trim() : raw.trim();
    const colon = term.indexOf(":");
    if (colon <= 0) continue;
    const serverPart = term.slice(0, colon).toLowerCase();
    if (!serverPart.includes("*")) names.add(serverPart);
  }
  return names;
}

function ConnectedMcpPolicyForm({
  organizationId,
  state,
  isOpen,
  closeDialog,
  targetPicker,
  everyoneOption,
  createMutation,
  updateMutation,
  invalidatePolicies,
}: {
  organizationId: string;
  state:
    | { mode: "create" }
    | { mode: "edit"; policy: GatewayMcpAccessPolicyRow };
  isOpen: boolean;
  closeDialog: () => void;
  targetPicker: Parameters<
    typeof GatewayMcpAccessPolicyFormDialog
  >[0]["targetPicker"];
  everyoneOption: Parameters<
    typeof GatewayMcpAccessPolicyFormDialog
  >[0]["everyoneOption"];
  createMutation: ReturnType<
    typeof api.aiGateway.mcpAccessPolicies.create.useMutation
  >;
  updateMutation: ReturnType<
    typeof api.aiGateway.mcpAccessPolicies.update.useMutation
  >;
  invalidatePolicies: () => Promise<void>;
}) {
  const [requestedServerIds, setRequestedServerIds] = useState<string[]>([]);
  const catalogQuery = api.aiGateway.mcpAccessPolicies.listCatalog.useQuery(
    { orgId: organizationId },
    { enabled: Boolean(organizationId) && isOpen, staleTime: 60_000 },
  );

  const onDemandServerIds = useMemo(() => {
    const servers = catalogQuery.data?.servers;
    if (!servers) return [];
    const uncachedIds = new Set(
      servers
        .filter((server) => server.toolsLoaded === false)
        .map((server) => server.id),
    );
    const ids = new Set<string>();
    if (state.mode === "edit") {
      const explicitNames = extractExplicitServerNames(state.policy.patterns);
      for (const server of servers) {
        if (
          uncachedIds.has(server.id) &&
          explicitNames.has(server.name.toLowerCase()) &&
          ids.size < MAX_ON_DEMAND_SERVERS
        ) {
          ids.add(server.id);
        }
      }
    }
    for (const id of requestedServerIds) {
      if (uncachedIds.has(id) && ids.size < MAX_ON_DEMAND_SERVERS) {
        ids.add(id);
      }
    }
    return [...ids];
  }, [catalogQuery.data?.servers, requestedServerIds, state]);

  const onDemandToolQueries = api.useQueries((t) =>
    onDemandServerIds.map((serverId) =>
      t.aiGateway.mcp.listTools(
        { orgId: organizationId, id: serverId },
        { enabled: Boolean(organizationId) && isOpen, staleTime: 5 * 60_000 },
      ),
    ),
  );

  const mergedCatalog = useMemo(() => {
    const base = catalogQuery.data;
    if (!base) return undefined;
    if (onDemandServerIds.length === 0) return base;
    const queryByServerId = new Map(
      onDemandServerIds.map((id, index) => [id, onDemandToolQueries[index]]),
    );
    return {
      servers: base.servers.map((server) => {
        const query = queryByServerId.get(server.id);
        if (!query || query.isPending) return server;
        if (query.isError) {
          return {
            ...server,
            toolsLoaded: true,
            toolsUnavailable: true,
            unavailableReason: "Failed to load tools from this server.",
          };
        }
        return {
          ...server,
          tools: query.data.tools.map(({ name }) => name),
          toolsLoaded: true,
          toolsUnavailable:
            query.data.error !== null && query.data.tools.length === 0,
          unavailableReason: query.data.error,
        };
      }),
    };
  }, [catalogQuery.data, onDemandServerIds, onDemandToolQueries]);

  const handleRequestServerTools = useCallback(
    (serverIds: readonly string[]) => {
      setRequestedServerIds((current) => {
        const next = new Set(current);
        for (const id of serverIds) {
          if (next.size >= MAX_ON_DEMAND_SERVERS) break;
          next.add(id);
        }
        return next.size === current.length ? current : [...next];
      });
    },
    [],
  );

  const isCatalogLoading =
    catalogQuery.isPending ||
    onDemandToolQueries.some((query) => query.isPending);

  const handleSubmit = async (values: GatewayMcpAccessPolicyFormValues) => {
    const assignments = targetOptionsToAssignments(values.targets);
    try {
      if (state.mode === "create") {
        await createMutation.mutateAsync({
          orgId: organizationId,
          name: values.name,
          patterns: values.patterns,
          assignments,
        });
      } else {
        await updateMutation.mutateAsync({
          orgId: organizationId,
          id: state.policy.id,
          name: values.name,
          patterns: values.patterns,
          expectedUpdatedAt: state.policy.updatedAt,
          assignments,
        });
      }
      await invalidatePolicies();
      closeDialog();
    } catch (error) {
      reportNonTrpcError(error, ERROR_REPORT_SCOPE);
    }
  };

  const initialValues: GatewayMcpAccessPolicyFormValues =
    state.mode === "create"
      ? { name: "", patterns: [], targets: [] }
      : {
          name: state.policy.name,
          patterns: state.policy.patterns,
          targets: assignmentsToTargetOptions(state.policy.assignments, {
            everyoneLabel: GATEWAY_DEFAULT_EVERYONE_LABEL,
          }),
        };

  return (
    <GatewayMcpAccessPolicyFormDialog
      mode={state.mode}
      initialValues={initialValues}
      catalog={mergedCatalog}
      isCatalogLoading={isCatalogLoading}
      onRequestServerTools={handleRequestServerTools}
      targetPicker={targetPicker}
      everyoneOption={everyoneOption}
      isSubmitting={
        state.mode === "create"
          ? createMutation.isPending
          : updateMutation.isPending
      }
      errorMessage={
        (state.mode === "create"
          ? createMutation.error?.message
          : updateMutation.error?.message) ?? null
      }
      onSubmit={handleSubmit}
    />
  );
}
