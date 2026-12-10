import type {
  GatewayVirtualModelConfig,
  GatewayVirtualModelHeaderConfig,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";

/** Strips empty sections, trims/lowercases header names, and deduplicates lists. */
export function normalizeVirtualModelConfig(
  config: GatewayVirtualModelConfig | undefined,
): GatewayVirtualModelConfig | undefined {
  if (!config) return undefined;

  const defaultParams =
    config.defaultParams && Object.keys(config.defaultParams).length > 0
      ? config.defaultParams
      : undefined;
  const overrideParams =
    config.overrideParams && Object.keys(config.overrideParams).length > 0
      ? config.overrideParams
      : undefined;
  const dropParams = normalizeUniqueStrings(config.dropParams, false);
  const fallbackStatusCodes = config.fallbackStatusCodes
    ? [...new Set(config.fallbackStatusCodes)].sort((a, b) => a - b)
    : undefined;
  const headers = normalizeHeaderConfig(config.headers);

  const normalized: GatewayVirtualModelConfig = {
    ...(defaultParams ? { defaultParams } : {}),
    ...(overrideParams ? { overrideParams } : {}),
    ...(dropParams && dropParams.length > 0 ? { dropParams } : {}),
    ...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
    ...(config.ttftTimeoutMs !== undefined
      ? { ttftTimeoutMs: config.ttftTimeoutMs }
      : {}),
    ...(config.retries !== undefined ? { retries: config.retries } : {}),
    ...(fallbackStatusCodes && fallbackStatusCodes.length > 0
      ? { fallbackStatusCodes }
      : {}),
    ...(headers ? { headers } : {}),
  };

  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function normalizeHeaderConfig(
  headers: GatewayVirtualModelHeaderConfig | undefined,
): GatewayVirtualModelHeaderConfig | undefined {
  if (!headers) return undefined;

  const setEntries = Object.entries(headers.set ?? {}).map(
    ([name, value]) => [name.trim().toLowerCase(), value] as const,
  );
  const set =
    setEntries.length > 0 ? Object.fromEntries(setEntries) : undefined;
  const remove = normalizeUniqueStrings(headers.remove, true);
  const forward = normalizeUniqueStrings(headers.forward, true);

  const normalized: GatewayVirtualModelHeaderConfig = {
    ...(set ? { set } : {}),
    ...(remove && remove.length > 0 ? { remove } : {}),
    ...(forward && forward.length > 0 ? { forward } : {}),
  };

  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function normalizeUniqueStrings(
  values: readonly string[] | undefined,
  lowercase: boolean,
): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = lowercase ? trimmed.toLowerCase() : trimmed;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result.length > 0 ? result : undefined;
}
