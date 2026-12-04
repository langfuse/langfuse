import type { RegexPreviewConfig } from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/components/GatewayGuardrailFormDialog/GatewayGuardrailFormDialog";
import type {
  GatewayGuardrailPreset,
  GatewayGuardrailTemplateKind,
} from "@/src/features/ai-gateway/types/gatewayGuardrail";

/** Builds the canonical preview config object so `configKey` matches across form and controller. */
export function toRegexPreviewConfig(
  templateKind: GatewayGuardrailTemplateKind,
  values: {
    presets: GatewayGuardrailPreset[];
    secretPrefixes: string[];
    containsWords?: string[];
    customRegex?: string | null;
  },
): RegexPreviewConfig {
  if (templateKind === "custom_regex") {
    return { customRegex: values.customRegex ?? "" };
  }
  if (templateKind === "contains") {
    return { containsWords: values.containsWords ?? [] };
  }
  return {
    presets: values.presets,
    secretPrefixes: templateKind === "secrets" ? values.secretPrefixes : [],
  };
}
