import { z } from "zod/v4";

import {
  GATEWAY_VIRTUAL_MODEL_MAX_SLUG_LENGTH,
  GATEWAY_VIRTUAL_MODEL_MAX_STEP_TARGETS,
  GATEWAY_VIRTUAL_MODEL_MAX_STEPS,
  GATEWAY_VIRTUAL_MODEL_SLUG_PATTERN,
  GATEWAY_VIRTUAL_MODEL_STEP_STRATEGIES,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

export const GatewayVirtualModelStepStrategySchema = z.enum(
  GATEWAY_VIRTUAL_MODEL_STEP_STRATEGIES,
);
export type GatewayVirtualModelStepStrategy = z.infer<
  typeof GatewayVirtualModelStepStrategySchema
>;

export const GatewayVirtualModelSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "Slug is required")
  .max(
    GATEWAY_VIRTUAL_MODEL_MAX_SLUG_LENGTH,
    `Slug must be at most ${GATEWAY_VIRTUAL_MODEL_MAX_SLUG_LENGTH} characters`,
  )
  .regex(
    GATEWAY_VIRTUAL_MODEL_SLUG_PATTERN,
    "Use lowercase letters, numbers, and hyphens only",
  );

const GatewayVirtualModelStepTargetSchema = z.object({
  connectionId: z.string().trim().min(1, "Select a model"),
  model: z.string().trim().min(1, "Select a model"),
  weight: z.number().int().min(1).max(100),
});

const GatewayVirtualModelStepSchema = z
  .object({
    strategy: GatewayVirtualModelStepStrategySchema,
    targets: z
      .array(GatewayVirtualModelStepTargetSchema)
      .min(1, "Each step needs at least one model")
      .max(
        GATEWAY_VIRTUAL_MODEL_MAX_STEP_TARGETS,
        `Each step can load balance at most ${GATEWAY_VIRTUAL_MODEL_MAX_STEP_TARGETS} models`,
      ),
  })
  .superRefine((step, ctx) => {
    const seen = new Set<string>();
    let totalWeight = 0;
    for (const [index, target] of step.targets.entries()) {
      const key = `${target.connectionId}\0${target.model}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["targets", index, "model"],
          message: "Duplicate model in this step",
        });
      }
      seen.add(key);
      totalWeight += target.weight;
    }
    if (step.targets.length > 1 && totalWeight !== 100) {
      ctx.addIssue({
        code: "custom",
        path: ["targets"],
        message: "Weights in a step must add up to 100%",
      });
    }
  });
export type GatewayVirtualModelStep = z.infer<
  typeof GatewayVirtualModelStepSchema
>;

export const GatewayVirtualModelStepsSchema = z
  .array(GatewayVirtualModelStepSchema)
  .min(1, "Add at least one routing step")
  .max(
    GATEWAY_VIRTUAL_MODEL_MAX_STEPS,
    `Virtual models can have at most ${GATEWAY_VIRTUAL_MODEL_MAX_STEPS} steps`,
  );

type GatewayVirtualModelStepTargetSummary = {
  connectionId: string;
  connectionName: string | null;
  provider: GatewayProvider | null;
  connectionStatus: "ENABLED" | "DISABLED" | "ERROR" | null;
  model: string;
  weight: number;
};

export type GatewayVirtualModelStepSummary = {
  strategy: GatewayVirtualModelStepStrategy;
  targets: GatewayVirtualModelStepTargetSummary[];
};

export type GatewayVirtualModelRow = {
  id: string;
  slug: string;
  fullSlug: string;
  steps: GatewayVirtualModelStepSummary[];
  createdAt: Date;
  updatedAt: Date;
};
