import { useCallback, type Ref } from "react";
import {
  Box,
  Hash,
  LayoutGrid,
  Split,
  type IconComponent,
} from "@langfuse/icons";

import {
  GatewayPatternsInput,
  type GatewayPatternSuggestionOption,
} from "@/src/features/ai-gateway/components/GatewayPatternsInput/GatewayPatternsInput";
import { providerIcons } from "@/src/features/ai-gateway/constants/providerIcons";
import { describeGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/describeGatewayPattern";
import { getGatewayModelPatternSuggestions } from "@/src/features/ai-gateway/fns/getGatewayModelPatternSuggestions";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";
import type { GatewayModelPatternSuggestion } from "@/src/features/ai-gateway/types/gatewayModelPatternSuggestion";

const NO_ENABLED_MODELS: GatewayEnabledModels = { models: [], connections: [] };

type ModelPatternsInputProps = {
  label: string;
  describedById: string | undefined;
  name: string;
  patterns: string[];
  enabledModels: GatewayEnabledModels | undefined;
  emptyRepresentsAll?: boolean;
  onPatternsChange: (patterns: string[]) => void;
  onBlur: () => void;
  inputRef: Ref<HTMLInputElement>;
};

/** Pattern chip input suggesting provider connections, models, virtual models, and globs. */
export function ModelPatternsInput({
  label,
  describedById,
  name,
  patterns,
  enabledModels = NO_ENABLED_MODELS,
  emptyRepresentsAll = true,
  onPatternsChange,
  onBlur,
  inputRef,
}: ModelPatternsInputProps) {
  const getSuggestions = useCallback(
    (query: string): GatewayPatternSuggestionOption[] =>
      getGatewayModelPatternSuggestions(query, enabledModels, patterns, {
        allowAllModelsWhenNonEmpty: !emptyRepresentsAll,
      }).map((suggestion) => ({
        pattern: suggestion.pattern,
        icon: toSuggestionIcon(suggestion),
      })),
    [enabledModels, patterns, emptyRepresentsAll],
  );

  return (
    <GatewayPatternsInput
      label={label}
      describedById={describedById}
      name={name}
      patterns={patterns}
      allLabel="All models"
      placeholder="Add models, connections or patterns"
      emptyMessage="No matching models."
      emptyRepresentsAll={emptyRepresentsAll}
      describePattern={describeModelPattern}
      getSuggestions={getSuggestions}
      onPatternsChange={onPatternsChange}
      onBlur={onBlur}
      inputRef={inputRef}
    />
  );
}

function describeModelPattern(pattern: string): string {
  return describeGatewayPattern(pattern, {
    itemPlural: "models",
    sourceSingular: "connection",
    supportVirtualModels: true,
  });
}

function toSuggestionIcon(
  suggestion: GatewayModelPatternSuggestion,
): IconComponent {
  switch (suggestion.kind) {
    case "model":
      return providerIcons[suggestion.provider];
    case "connection":
      return Box;
    case "virtual-model":
      return Split;
    case "pattern":
    case "typed-pattern":
      return Hash;
    case "all-models":
      return LayoutGrid;
  }
}
