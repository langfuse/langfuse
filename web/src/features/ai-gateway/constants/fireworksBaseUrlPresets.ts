import type { BaseUrlPreset } from "@/src/types/baseUrlPreset";

/**
 * Fireworks AI regional inference endpoints, per
 * https://docs.fireworks.ai/accounts/data-residency.
 */
export const fireworksBaseUrlPresets: BaseUrlPreset[] = [
  {
    label: "Default",
    url: "https://api.fireworks.ai/inference/v1",
    isDefault: true,
  },
  {
    label: "US data residency",
    url: "https://us.api.fireworks.ai/inference/v1",
  },
];

export const FIREWORKS_DATA_RESIDENCY_HINT =
  "Use the US endpoint for US-only serverless models and US dedicated deployments.";
