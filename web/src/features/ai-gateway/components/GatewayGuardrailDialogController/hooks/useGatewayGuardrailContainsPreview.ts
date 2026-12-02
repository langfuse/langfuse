import { useState } from "react";

import type { ContainsWordsPreviewControl } from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/components/GatewayGuardrailFormDialog/GatewayGuardrailFormDialog";
import {
  GATEWAY_GUARDRAIL_MAX_CONTAINS_WORDS,
  GATEWAY_GUARDRAIL_PREVIEW_TEXT_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import { splitContainsWordsText } from "@/src/features/ai-gateway/types/gatewayGuardrail";
import { useDebounce } from "@/src/hooks/useDebounce";
import { api, sendAsPostOption } from "@/src/utils/api";

const PREVIEW_DEBOUNCE_MS = 200;

/** Validates a keyword list and previews matches via the gateway WASM engine. */
export function useGatewayGuardrailContainsPreview(params: {
  organizationId: string;
  enabled: boolean;
  initialContainsText: string;
  initialText: string;
}): ContainsWordsPreviewControl {
  const [input, setInput] = useState(() => ({
    containsText: params.initialContainsText,
    text: params.initialText,
  }));

  const debouncedUpdate = useDebounce(
    (containsText: string, text: string) => {
      setInput({ containsText, text });
    },
    PREVIEW_DEBOUNCE_MS,
    false,
  );

  const words = splitContainsWordsText(input.containsText);
  const boundedText = input.text.slice(
    0,
    GATEWAY_GUARDRAIL_PREVIEW_TEXT_MAX_LENGTH,
  );
  const canQuery =
    params.enabled &&
    words.length > 0 &&
    words.length <= GATEWAY_GUARDRAIL_MAX_CONTAINS_WORDS * 2;

  const previewQuery = api.aiGateway.guardrails.previewContainsWords.useQuery(
    {
      orgId: params.organizationId,
      words,
      text: boundedText,
    },
    {
      ...sendAsPostOption,
      enabled: canQuery,
      retry: false,
    },
  );

  return {
    containsText: input.containsText,
    text: boundedText,
    isFetching: canQuery && previewQuery.isFetching,
    result: canQuery ? (previewQuery.data ?? null) : null,
    onChange: debouncedUpdate,
  };
}
