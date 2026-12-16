import { z } from "zod/v4";

import {
  GATEWAY_VIRTUAL_MODEL_FORBIDDEN_PARAM_KEYS,
  GATEWAY_VIRTUAL_MODEL_MAX_DROP_PARAMS,
  GATEWAY_VIRTUAL_MODEL_MAX_HEADERS,
  GATEWAY_VIRTUAL_MODEL_MAX_PARAM_JSON_BYTES,
  GATEWAY_VIRTUAL_MODEL_MAX_PARAM_KEY_LENGTH,
  GATEWAY_VIRTUAL_MODEL_MAX_PARAMS,
  GATEWAY_VIRTUAL_MODEL_MAX_RETRIES,
  GATEWAY_VIRTUAL_MODEL_MAX_SLUG_LENGTH,
  GATEWAY_VIRTUAL_MODEL_MAX_STEP_TARGETS,
  GATEWAY_VIRTUAL_MODEL_MAX_STEPS,
  GATEWAY_VIRTUAL_MODEL_MAX_TIMEOUT_MS,
  GATEWAY_VIRTUAL_MODEL_MIN_TIMEOUT_MS,
  GATEWAY_VIRTUAL_MODEL_PARAM_KEY_PATTERN,
  GATEWAY_VIRTUAL_MODEL_RESERVED_PARAM_KEYS,
  GATEWAY_VIRTUAL_MODEL_SLUG_PATTERN,
  GATEWAY_VIRTUAL_MODEL_STEP_STRATEGIES,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import {
  GATEWAY_HEADER_MAX_NAME_LENGTH,
  GATEWAY_HEADER_MAX_VALUE_LENGTH,
  GATEWAY_HEADER_NAME_PATTERN,
  GATEWAY_HEADER_VALUE_PATTERN,
  GATEWAY_VIRTUAL_MODEL_FORBIDDEN_HEADER_NAMES,
  GATEWAY_VIRTUAL_MODEL_FORBIDDEN_HEADER_PREFIXES,
} from "@/src/features/ai-gateway/constants/gatewayHeaders";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

const utf8Encoder = new TextEncoder();

export type GatewayVirtualModelJsonValue =
  | string
  | number
  | boolean
  | null
  | GatewayVirtualModelJsonValue[]
  | { [key: string]: GatewayVirtualModelJsonValue };

const GatewayVirtualModelJsonValueSchema: z.ZodType<GatewayVirtualModelJsonValue> =
  z.lazy(() =>
    z.union([
      z.string(),
      z.number().refine(Number.isFinite, "Numbers must be finite"),
      z.boolean(),
      z.null(),
      z.array(GatewayVirtualModelJsonValueSchema),
      z.record(z.string(), GatewayVirtualModelJsonValueSchema),
    ]),
  );

const GatewayVirtualModelParamsMapSchema = z
  .record(z.string(), GatewayVirtualModelJsonValueSchema)
  .superRefine((params, ctx) => {
    const keys = Object.keys(params);
    if (keys.length > GATEWAY_VIRTUAL_MODEL_MAX_PARAMS) {
      ctx.addIssue({
        code: "custom",
        message: `At most ${GATEWAY_VIRTUAL_MODEL_MAX_PARAMS} parameters are allowed`,
      });
      return;
    }
    for (const key of keys) {
      const error = getVirtualModelParamKeyError(key, "override");
      if (error) {
        ctx.addIssue({ code: "custom", path: [key], message: error });
      }
    }
    const serializedBytes = utf8Encoder.encode(
      JSON.stringify(params),
    ).byteLength;
    if (serializedBytes > GATEWAY_VIRTUAL_MODEL_MAX_PARAM_JSON_BYTES) {
      ctx.addIssue({
        code: "custom",
        message: `Parameters JSON must be at most ${GATEWAY_VIRTUAL_MODEL_MAX_PARAM_JSON_BYTES} bytes`,
      });
    }
  });

const GatewayVirtualModelDropParamSchema = z
  .string()
  .trim()
  .superRefine((key, ctx) => {
    const error = getVirtualModelParamKeyError(key, "drop");
    if (error) {
      ctx.addIssue({ code: "custom", message: error });
    }
  });

const GatewayVirtualModelHeaderListSchema = z
  .array(z.string().trim().min(1, "Header name cannot be empty"))
  .max(
    GATEWAY_VIRTUAL_MODEL_MAX_HEADERS,
    `At most ${GATEWAY_VIRTUAL_MODEL_MAX_HEADERS} headers are allowed`,
  )
  .superRefine((names, ctx) => {
    const seen = new Set<string>();
    for (const [index, name] of names.entries()) {
      const error = getVirtualModelHeaderError({ name });
      if (error) {
        ctx.addIssue({ code: "custom", path: [index], message: error });
        continue;
      }
      const lower = name.toLowerCase();
      if (seen.has(lower)) {
        ctx.addIssue({
          code: "custom",
          path: [index],
          message: `Duplicate header name: ${name}`,
        });
      }
      seen.add(lower);
    }
  });

const GatewayVirtualModelHeaderValueSchema = z
  .object({
    secret: z.boolean(),
    value: z.string(),
  })
  .strict();
export type GatewayVirtualModelHeaderValue = z.infer<
  typeof GatewayVirtualModelHeaderValueSchema
>;

const GatewayVirtualModelHeaderConfigSchema = z
  .object({
    set: z
      .record(z.string(), GatewayVirtualModelHeaderValueSchema)
      .superRefine((headers, ctx) => {
        const entries = Object.entries(headers);
        if (entries.length > GATEWAY_VIRTUAL_MODEL_MAX_HEADERS) {
          ctx.addIssue({
            code: "custom",
            message: `At most ${GATEWAY_VIRTUAL_MODEL_MAX_HEADERS} headers are allowed`,
          });
          return;
        }
        const seen = new Set<string>();
        for (const [name, headerObj] of entries) {
          const error = getVirtualModelHeaderError({
            name,
            // An empty value on a secret header is permitted on update so an
            // existing encrypted secret can be preserved without re-entering it.
            value:
              headerObj.secret && headerObj.value === ""
                ? undefined
                : headerObj.value,
          });
          if (error) {
            ctx.addIssue({ code: "custom", path: [name], message: error });
            continue;
          }
          const lower = name.trim().toLowerCase();
          if (seen.has(lower)) {
            ctx.addIssue({
              code: "custom",
              path: [name],
              message: `Duplicate header name: ${name}`,
            });
          }
          seen.add(lower);
        }
      })
      .optional(),
    remove: GatewayVirtualModelHeaderListSchema.optional(),
  })
  .strict();
export type GatewayVirtualModelHeaderConfig = z.infer<
  typeof GatewayVirtualModelHeaderConfigSchema
>;

export const GatewayVirtualModelConfigSchema = z
  .object({
    overrideParams: GatewayVirtualModelParamsMapSchema.optional(),
    dropParams: z
      .array(GatewayVirtualModelDropParamSchema)
      .max(
        GATEWAY_VIRTUAL_MODEL_MAX_DROP_PARAMS,
        `At most ${GATEWAY_VIRTUAL_MODEL_MAX_DROP_PARAMS} dropped parameters are allowed`,
      )
      .optional(),
    timeoutMs: z
      .number()
      .int("Timeout must be a whole number of milliseconds")
      .min(
        GATEWAY_VIRTUAL_MODEL_MIN_TIMEOUT_MS,
        `Timeout must be at least ${GATEWAY_VIRTUAL_MODEL_MIN_TIMEOUT_MS} ms`,
      )
      .max(
        GATEWAY_VIRTUAL_MODEL_MAX_TIMEOUT_MS,
        `Timeout must be at most ${GATEWAY_VIRTUAL_MODEL_MAX_TIMEOUT_MS} ms`,
      )
      .optional(),
    retries: z
      .number()
      .int("Retries must be a whole number")
      .min(0, "Retries cannot be negative")
      .max(
        GATEWAY_VIRTUAL_MODEL_MAX_RETRIES,
        `At most ${GATEWAY_VIRTUAL_MODEL_MAX_RETRIES} retries are allowed`,
      )
      .optional(),
    headers: GatewayVirtualModelHeaderConfigSchema.optional(),
  })
  .strict()
  .transform((config) => {
    const overrideParams =
      config.overrideParams && Object.keys(config.overrideParams).length > 0
        ? config.overrideParams
        : undefined;
    const dropParams = uniqueTrimmedStrings(config.dropParams, false);
    const setEntries = Object.entries(config.headers?.set ?? {}).map(
      ([name, value]) => [name.trim().toLowerCase(), value] as const,
    );
    const set =
      setEntries.length > 0 ? Object.fromEntries(setEntries) : undefined;
    const remove = uniqueTrimmedStrings(config.headers?.remove, true);
    const headers =
      set || remove
        ? { ...(set ? { set } : {}), ...(remove ? { remove } : {}) }
        : undefined;

    return {
      ...(overrideParams ? { overrideParams } : {}),
      ...(dropParams ? { dropParams } : {}),
      ...(config.timeoutMs !== undefined
        ? { timeoutMs: config.timeoutMs }
        : {}),
      ...(config.retries !== undefined && config.retries > 0
        ? { retries: config.retries }
        : {}),
      ...(headers ? { headers } : {}),
    };
  });
export type GatewayVirtualModelConfig = z.infer<
  typeof GatewayVirtualModelConfigSchema
>;

const GatewayVirtualModelStoredHeaderConfigSchema = z
  .object({
    set: z.record(z.string(), GatewayVirtualModelHeaderValueSchema).optional(),
    remove: z.array(z.string()).optional(),
  })
  .strict();

/**
 * Lightweight structural schema for already-validated configs stored in DB/Redis
 * (where secret header values hold encrypted ciphertext), avoiding save-time
 * `JSON.stringify` / `TextEncoder` / regex passes on the hot path.
 */
export const GatewayVirtualModelStoredConfigSchema = z
  .object({
    overrideParams: z
      .record(z.string(), GatewayVirtualModelJsonValueSchema)
      .optional(),
    dropParams: z.array(z.string()).optional(),
    timeoutMs: z.number().int().optional(),
    retries: z.number().int().optional(),
    headers: GatewayVirtualModelStoredHeaderConfigSchema.optional(),
  })
  .strict();

export const GatewayVirtualModelStepStrategySchema = z.enum(
  GATEWAY_VIRTUAL_MODEL_STEP_STRATEGIES,
);
export type GatewayVirtualModelStepStrategy = z.infer<
  typeof GatewayVirtualModelStepStrategySchema
>;

export const GatewayVirtualModelStoredStepsSchema = z.array(
  z.object({
    strategy: GatewayVirtualModelStepStrategySchema,
    targets: z.array(
      z.object({
        id: z.string().optional(),
        connectionId: z.string(),
        model: z.string(),
        weight: z.number().int(),
        config: GatewayVirtualModelStoredConfigSchema.optional(),
      }),
    ),
  }),
);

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

const GatewayVirtualModelStepTargetSchema = z
  .object({
    id: z.string().trim().min(1).max(64).optional(),
    connectionId: z.string().trim().min(1, "Select a model"),
    model: z.string().trim().min(1, "Select a model"),
    weight: z.number().int().min(1).max(100),
    config: GatewayVirtualModelConfigSchema.optional(),
  })
  .transform(({ config, ...rest }) => ({
    ...rest,
    ...(config && Object.keys(config).length > 0 ? { config } : {}),
  }));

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
  id?: string;
  connectionId: string;
  connectionName: string | null;
  provider: GatewayProvider | null;
  connectionStatus: "ENABLED" | "DISABLED" | "ERROR" | null;
  model: string;
  weight: number;
  config?: GatewayVirtualModelConfig;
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

function uniqueTrimmedStrings(
  values: readonly string[] | undefined,
  lowercase: boolean,
): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = lowercase ? trimmed.toLowerCase() : trimmed;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result.length > 0 ? result : undefined;
}

function getVirtualModelParamKeyError(
  key: string,
  action: "override" | "drop",
): string | null {
  const trimmed = key.trim();
  if (!trimmed || trimmed !== key) {
    return "Parameter names must be non-empty without surrounding spaces";
  }
  if (key.length > GATEWAY_VIRTUAL_MODEL_MAX_PARAM_KEY_LENGTH) {
    return `Parameter name must be at most ${GATEWAY_VIRTUAL_MODEL_MAX_PARAM_KEY_LENGTH} characters`;
  }
  if (
    GATEWAY_VIRTUAL_MODEL_FORBIDDEN_PARAM_KEYS.has(key) ||
    !GATEWAY_VIRTUAL_MODEL_PARAM_KEY_PATTERN.test(key)
  ) {
    return "Use a top-level parameter name (for example, max_tokens or thinking)";
  }
  if (GATEWAY_VIRTUAL_MODEL_RESERVED_PARAM_KEYS.has(key)) {
    return action === "override"
      ? `The "${key}" parameter cannot be overridden`
      : `The "${key}" parameter cannot be dropped`;
  }
  return null;
}

function getVirtualModelHeaderError(params: {
  name: string;
  value?: string;
}): string | null {
  const trimmedName = params.name.trim();
  if (!trimmedName) {
    return "Header name is required";
  }
  if (trimmedName.length > GATEWAY_HEADER_MAX_NAME_LENGTH) {
    return `Header name must be at most ${GATEWAY_HEADER_MAX_NAME_LENGTH} characters`;
  }
  if (!GATEWAY_HEADER_NAME_PATTERN.test(trimmedName)) {
    return `Invalid header name: ${trimmedName}`;
  }
  const lowerName = trimmedName.toLowerCase();
  if (
    GATEWAY_VIRTUAL_MODEL_FORBIDDEN_HEADER_NAMES.has(lowerName) ||
    GATEWAY_VIRTUAL_MODEL_FORBIDDEN_HEADER_PREFIXES.some((prefix) =>
      lowerName.startsWith(prefix),
    )
  ) {
    return `The ${trimmedName} header cannot be overridden`;
  }
  if (params.value !== undefined) {
    if (params.value.length > GATEWAY_HEADER_MAX_VALUE_LENGTH) {
      return `The ${trimmedName} header value must be at most ${GATEWAY_HEADER_MAX_VALUE_LENGTH} characters`;
    }
    if (!GATEWAY_HEADER_VALUE_PATTERN.test(params.value)) {
      return `The ${trimmedName} header value must be printable ASCII`;
    }
  }
  return null;
}
