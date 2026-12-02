import { findBaseUrlPreset } from "@/src/components/BaseUrlPicker/fns/findBaseUrlPreset";
import { openAiBaseUrlPresets } from "@/src/constants/openAiBaseUrlPresets";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

/** Whether a connection is an OpenAI connection whose base URL is not one of the OpenAI presets. */
export function isCustomOpenAiBaseUrl(
  provider: GatewayProvider,
  baseURL: string | null | undefined,
): boolean {
  return (
    provider === "OPENAI" &&
    !findBaseUrlPreset(openAiBaseUrlPresets, baseURL ?? "")
  );
}
