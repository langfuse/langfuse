import preview from "@/.storybook/preview";
import type { GatewayEnabledModel } from "@/src/features/ai-gateway/types/gatewayEnabledModel";
import { AllowedModelsPreview } from "./AllowedModelsPreview";

const MODELS: GatewayEnabledModel[] = [
  { slug: "OpenAI:gpt-5-mini", model: "gpt-5-mini", provider: "OPENAI" },
  {
    slug: "OpenAI:gpt-5-mini-2025-08-07",
    model: "gpt-5-mini-2025-08-07",
    provider: "OPENAI",
  },
  {
    slug: "Azure OpenAI:gpt-5-mini",
    model: "gpt-5-mini",
    provider: "AZURE",
  },
  { slug: "OpenAI:o3-2025-04-16", model: "o3-2025-04-16", provider: "OPENAI" },
  {
    slug: "OpenAI:gpt-5.2-2025-12-11",
    model: "gpt-5.2-2025-12-11",
    provider: "OPENAI",
  },
  { slug: "OpenAI:gpt-4.1-mini", model: "gpt-4.1-mini", provider: "OPENAI" },
  { slug: "OpenAI:gpt-4o-mini", model: "gpt-4o-mini", provider: "OPENAI" },
];

const ALLOWED_SLUGS = new Set([
  "OpenAI:gpt-5-mini",
  "OpenAI:gpt-5-mini-2025-08-07",
  "Azure OpenAI:gpt-5-mini",
]);

const meta = preview.meta({
  component: AllowedModelsPreview,
});

export const Collapsed = meta.story({
  args: {
    models: MODELS,
    allowedSlugs: ALLOWED_SLUGS,
    unknownCatalogConnectionNames: [],
    subjectLabel: "Assigned callers",
  },
});

export const Expanded = meta.story({
  args: {
    models: MODELS,
    allowedSlugs: ALLOWED_SLUGS,
    unknownCatalogConnectionNames: [],
    subjectLabel: "Assigned callers",
    defaultExpanded: true,
  },
});

export const NoneAllowed = meta.story({
  args: {
    models: MODELS,
    allowedSlugs: new Set<string>(),
    unknownCatalogConnectionNames: [],
    subjectLabel: "Assigned callers",
    defaultExpanded: true,
  },
});
