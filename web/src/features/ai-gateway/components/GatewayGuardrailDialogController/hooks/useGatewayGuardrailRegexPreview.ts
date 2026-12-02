import { useState } from "react";

import type { CustomRegexPreviewControl } from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/components/GatewayGuardrailFormDialog/GatewayGuardrailFormDialog";
import {
  GATEWAY_GUARDRAIL_MAX_CONTAINS_WORDS,
  GATEWAY_GUARDRAIL_MAX_CUSTOM_REGEX_LENGTH,
  GATEWAY_GUARDRAIL_PREVIEW_TEXT_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import { splitContainsWordsText } from "@/src/features/ai-gateway/types/gatewayGuardrail";
import { useDebounce } from "@/src/hooks/useDebounce";
import { api, sendAsPostOption } from "@/src/utils/api";

const PREVIEW_DEBOUNCE_MS = 200;

/** Validates a custom regex or keyword list and previews matches via the gateway WASM engine. */
export function useGatewayGuardrailRegexPreview(params: {
  organizationId: string;
  mode: "custom_regex" | "contains" | null;
  initialPattern: string;
  initialText: string;
}): CustomRegexPreviewControl {
  const [input, setInput] = useState(() => ({
    pattern: params.initialPattern,
    text: params.initialText,
  }));

  const debouncedUpdate = useDebounce(
    (pattern: string, text: string) => {
      setInput({ pattern, text });
    },
    PREVIEW_DEBOUNCE_MS,
    false,
  );

  const boundedText = input.text.slice(
    0,
    GATEWAY_GUARDRAIL_PREVIEW_TEXT_MAX_LENGTH,
  );
  const canQueryRegex =
    params.mode === "custom_regex" &&
    input.pattern.length > 0 &&
    input.pattern.length <= GATEWAY_GUARDRAIL_MAX_CUSTOM_REGEX_LENGTH;
  const words =
    params.mode === "contains" ? splitContainsWordsText(input.pattern) : [];
  const canQueryContains =
    params.mode === "contains" &&
    words.length > 0 &&
    words.length <= GATEWAY_GUARDRAIL_MAX_CONTAINS_WORDS * 2;

  const regexQuery = api.aiGateway.guardrails.previewRegex.useQuery(
    {
      orgId: params.organizationId,
      pattern: input.pattern,
      text: boundedText,
    },
    { ...sendAsPostOption, enabled: canQueryRegex, retry: false },
  );
  const containsQuery = api.aiGateway.guardrails.previewContainsWords.useQuery(
    {
      orgId: params.organizationId,
      words,
      text: boundedText,
    },
    { ...sendAsPostOption, enabled: canQueryContains, retry: false },
  );

  const activeQuery = params.mode === "contains" ? containsQuery : regexQuery;
  const canQuery = canQueryRegex || canQueryContains;

  return {
    pattern: input.pattern,
    text: boundedText,
    isFetching: canQuery && activeQuery.isFetching,
    result: canQuery ? (activeQuery.data ?? null) : null,
    onChange: debouncedUpdate,
  };
}
