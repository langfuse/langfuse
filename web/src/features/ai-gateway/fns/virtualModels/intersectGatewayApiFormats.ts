import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";

/**
 * Returns the API formats supported by every target in `formatLists`.
 * Returns `null` when `formatLists` is empty (no constraints yet).
 */
export function intersectGatewayApiFormats(
  formatLists: readonly (readonly GatewayApiFormat[])[],
): GatewayApiFormat[] | null {
  if (formatLists.length === 0) return null;
  let shared = [...formatLists[0]!];
  for (let i = 1; i < formatLists.length; i++) {
    const allowed = new Set(formatLists[i]!);
    shared = shared.filter((format) => allowed.has(format));
    if (shared.length === 0) return [];
  }
  return shared;
}
