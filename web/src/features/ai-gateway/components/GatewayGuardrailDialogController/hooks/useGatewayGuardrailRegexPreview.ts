import { useState } from "react";

import type {
  RegexPreviewConfig,
  RegexPreviewControl,
} from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/components/GatewayGuardrailFormDialog/GatewayGuardrailFormDialog";
import {
  GATEWAY_GUARDRAIL_MAX_CONTAINS_WORDS,
  GATEWAY_GUARDRAIL_MAX_CUSTOM_REGEX_LENGTH,
  GATEWAY_GUARDRAIL_PREVIEW_TEXT_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import { useDebounce } from "@/src/hooks/useDebounce";
import { api, sendAsPostOption } from "@/src/utils/api";

const PREVIEW_DEBOUNCE_MS = 200;

/** Validates a regex guardrail config and previews matches via the gateway WASM engine. */
export function useGatewayGuardrailRegexPreview(params: {
  organizationId: string;
  enabled: boolean;
  initialConfig: RegexPreviewConfig;
  initialText: string;
}): RegexPreviewControl {
  const [input, setInput] = useState(() => ({
    config: params.initialConfig,
    configKey: JSON.stringify(params.initialConfig),
    text: params.initialText,
  }));

  const debouncedUpdate = useDebounce(
    (config: RegexPreviewConfig, text: string) => {
      setInput({ config, configKey: JSON.stringify(config), text });
    },
    PREVIEW_DEBOUNCE_MS,
    false,
  );

  const boundedText = input.text.slice(
    0,
    GATEWAY_GUARDRAIL_PREVIEW_TEXT_MAX_LENGTH,
  );
  const { presets, secretPrefixes, containsWords, customRegex } = input.config;
  const hasRule =
    (presets?.length ?? 0) > 0 ||
    (secretPrefixes?.length ?? 0) > 0 ||
    ((containsWords?.length ?? 0) > 0 &&
      (containsWords?.length ?? 0) <= GATEWAY_GUARDRAIL_MAX_CONTAINS_WORDS) ||
    (customRegex !== undefined &&
      customRegex.length > 0 &&
      customRegex.length <= GATEWAY_GUARDRAIL_MAX_CUSTOM_REGEX_LENGTH);
  const canQuery = params.enabled && hasRule;

  const previewQuery = api.aiGateway.guardrails.previewRegex.useQuery(
    {
      orgId: params.organizationId,
      presets: presets && presets.length > 0 ? presets : undefined,
      secretPrefixes:
        secretPrefixes && secretPrefixes.length > 0
          ? secretPrefixes
          : undefined,
      containsWords:
        containsWords && containsWords.length > 0 ? containsWords : undefined,
      customRegex: customRegex || undefined,
      text: boundedText,
    },
    {
      ...sendAsPostOption,
      enabled: canQuery,
      retry: false,
    },
  );

  return {
    configKey: input.configKey,
    text: boundedText,
    isFetching: canQuery && previewQuery.isFetching,
    result: canQuery ? (previewQuery.data ?? null) : null,
    onChange: debouncedUpdate,
  };
}
