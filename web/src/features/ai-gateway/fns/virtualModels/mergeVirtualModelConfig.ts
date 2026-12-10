import { normalizeVirtualModelConfig } from "@/src/features/ai-gateway/fns/virtualModels/normalizeVirtualModelConfig";
import type {
  GatewayVirtualModelConfig,
  GatewayVirtualModelHeaderConfig,
  GatewayVirtualModelJsonValue,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";

/**
 * Merges virtual-model defaults with target-specific overrides into one
 * effective per-target config. Target settings take precedence over virtual
 * model defaults; returns `undefined` when neither sets any option.
 */
export function mergeVirtualModelConfig(
  virtualModelConfig: GatewayVirtualModelConfig | undefined,
  targetConfig: GatewayVirtualModelConfig | undefined,
): GatewayVirtualModelConfig | undefined {
  const vm = normalizeVirtualModelConfig(virtualModelConfig);
  const target = normalizeVirtualModelConfig(targetConfig);
  if (!vm) return target;
  if (!target) return vm;

  const defaultParams = mergeParamObjects(
    vm.defaultParams,
    target.defaultParams,
  );
  const overrideParams = mergeParamObjects(
    vm.overrideParams,
    target.overrideParams,
  );
  const dropParams = mergeUniqueLists(vm.dropParams, target.dropParams);
  const headers = mergeHeaders(vm.headers, target.headers);

  return normalizeVirtualModelConfig({
    defaultParams,
    overrideParams,
    dropParams,
    timeoutMs: target.timeoutMs ?? vm.timeoutMs,
    ttftTimeoutMs: target.ttftTimeoutMs ?? vm.ttftTimeoutMs,
    retries: target.retries ?? vm.retries,
    fallbackStatusCodes: target.fallbackStatusCodes ?? vm.fallbackStatusCodes,
    headers,
  });
}

function isPlainObject(
  value: GatewayVirtualModelJsonValue | undefined,
): value is { [key: string]: GatewayVirtualModelJsonValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeParamObjects(
  base: Record<string, GatewayVirtualModelJsonValue> | undefined,
  override: Record<string, GatewayVirtualModelJsonValue> | undefined,
): Record<string, GatewayVirtualModelJsonValue> | undefined {
  if (!base) return override;
  if (!override) return base;

  const merged: Record<string, GatewayVirtualModelJsonValue> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const existing = merged[key];
    if (isPlainObject(existing) && isPlainObject(value)) {
      merged[key] = mergeParamObjects(existing, value) ?? value;
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

function mergeHeaders(
  base: GatewayVirtualModelHeaderConfig | undefined,
  override: GatewayVirtualModelHeaderConfig | undefined,
): GatewayVirtualModelHeaderConfig | undefined {
  if (!base) return override;
  if (!override) return base;

  const overrideRemoveSet = new Set(
    (override.remove ?? []).map((name) => name.toLowerCase()),
  );
  const overrideSetKeys = new Set(
    Object.keys(override.set ?? {}).map((name) => name.toLowerCase()),
  );

  // Target-level `remove` cancels inherited VM-level `set`, while target-level
  // `set` cancels inherited VM-level `remove`.
  const mergedSet: Record<string, string> = {};
  for (const [name, value] of Object.entries(base.set ?? {})) {
    const lower = name.toLowerCase();
    if (!overrideRemoveSet.has(lower)) {
      mergedSet[lower] = value;
    }
  }
  for (const [name, value] of Object.entries(override.set ?? {})) {
    mergedSet[name.toLowerCase()] = value;
  }

  const mergedRemove = mergeUniqueLists(
    (base.remove ?? []).filter(
      (name) => !overrideSetKeys.has(name.toLowerCase()),
    ),
    override.remove,
  );
  const mergedForward = mergeUniqueLists(base.forward, override.forward);

  return {
    ...(Object.keys(mergedSet).length > 0 ? { set: mergedSet } : {}),
    ...(mergedRemove ? { remove: mergedRemove } : {}),
    ...(mergedForward ? { forward: mergedForward } : {}),
  };
}

function mergeUniqueLists(
  base: readonly string[] | undefined,
  override: readonly string[] | undefined,
): string[] | undefined {
  const combined = [...(base ?? []), ...(override ?? [])];
  if (combined.length === 0) return undefined;
  return [...new Set(combined)];
}
