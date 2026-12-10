import type { GatewayVirtualModelConfig } from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import {
  emptyVirtualModelConfigDraft,
  type VirtualModelConfigDraft,
} from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/emptyVirtualModelConfigDraft";

export function toVirtualModelConfigDraft(
  config: GatewayVirtualModelConfig | undefined,
): VirtualModelConfigDraft {
  if (!config) return emptyVirtualModelConfigDraft();
  return {
    defaultParamsText: config.defaultParams
      ? JSON.stringify(config.defaultParams, null, 2)
      : "",
    overrideParamsText: config.overrideParams
      ? JSON.stringify(config.overrideParams, null, 2)
      : "",
    dropParamsText: (config.dropParams ?? []).join(", "),
    timeoutMsText:
      config.timeoutMs !== undefined ? String(config.timeoutMs) : "",
    ttftTimeoutMsText:
      config.ttftTimeoutMs !== undefined ? String(config.ttftTimeoutMs) : "",
    retriesText: config.retries !== undefined ? String(config.retries) : "",
    fallbackStatusCodesText: (config.fallbackStatusCodes ?? []).join(", "),
    setHeaders: Object.entries(config.headers?.set ?? {}).map(
      ([name, value], index) => ({
        id: `header-${index}-${name}`,
        name,
        value,
      }),
    ),
    removeHeadersText: (config.headers?.remove ?? []).join(", "),
    forwardHeadersText: (config.headers?.forward ?? []).join(", "),
  };
}
