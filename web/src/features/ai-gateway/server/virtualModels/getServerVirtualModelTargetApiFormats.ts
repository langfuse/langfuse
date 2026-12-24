import { getVirtualModelTargetApiFormats } from "@/src/features/ai-gateway/fns/virtualModels/getVirtualModelTargetApiFormats";
import {
  type GatewayApiFormat,
  gatewayApiFormats,
  providerSupportsApiFormat,
} from "@/src/features/ai-gateway/server/provider/registry";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

const CATALOG_REPORTED_MULTI_TYPE_PROVIDERS = new Set<GatewayProvider>([
  "VERCEL",
  "OPENROUTER",
  "AZURE",
]);

export function providerReportsModelApiFormatsInCatalog(
  provider: GatewayProvider,
): boolean {
  return CATALOG_REPORTED_MULTI_TYPE_PROVIDERS.has(provider);
}

/**
 * Resolves a virtual model target's supported API formats on the server.
 *
 * When catalog-reported formats are available (e.g. `/v1/models`, save-time
 * with a warm catalog), prefers them directly. When the catalog was not
 * consulted (`catalogAvailable: false`, e.g. `/resolve` hot path or catalog
 * unavailable), providers whose model types come only from catalog metadata
 * (`VERCEL`, `OPENROUTER`, `AZURE`) fall back to all formats the provider
 * supports so embedding and decision targets are not dropped.
 */
export function getServerVirtualModelTargetApiFormats(params: {
  provider: GatewayProvider;
  modelId: string;
  reportedFormats?: readonly GatewayApiFormat[];
  catalogAvailable: boolean;
}): readonly GatewayApiFormat[] {
  if (params.reportedFormats && params.reportedFormats.length > 0) {
    return params.reportedFormats;
  }
  if (
    !params.catalogAvailable &&
    CATALOG_REPORTED_MULTI_TYPE_PROVIDERS.has(params.provider)
  ) {
    return gatewayApiFormats.filter((format) =>
      providerSupportsApiFormat(params.provider, format),
    );
  }
  return getVirtualModelTargetApiFormats(params.provider, params.modelId);
}
