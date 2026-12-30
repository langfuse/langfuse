import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";
import type { RouterOutputs } from "@/src/utils/api";

type ModelRefreshResult = RouterOutputs["aiGateway"]["refreshModels"][number];

/** Collects discovered model IDs from connections whose providers do not report billed cost directly. */
export function getGatewayNonBilledDiscoveredModels(
  results: readonly ModelRefreshResult[] | undefined,
  connections:
    | ReadonlyArray<{ id: string; provider: GatewayProvider }>
    | undefined,
): string[] {
  const billedCostConnectionIds = new Set(
    (connections ?? [])
      .filter((connection) => providerReportsBilledCost(connection.provider))
      .map((connection) => connection.id),
  );
  return (results ?? []).flatMap((result) =>
    result.success && !billedCostConnectionIds.has(result.connectionId)
      ? result.models
      : [],
  );
}
