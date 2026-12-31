import { z } from "zod/v4";
import {
  gatewayApiFormats,
  PricingTierAttributeConditionSchema,
  PricingTierUsageConditionSchema,
} from "@langfuse/shared";
import {
  alibabaCloudOrigin,
  GatewayAlibabaCloudConfigSchema,
} from "@/src/features/ai-gateway/server/provider/alibabaCloud";
import {
  getGatewayAzureAccessToken,
  isGatewayAzureEntraCredential,
} from "@/src/features/ai-gateway/server/provider/azure";
import {
  bedrockRuntimeOrigin,
  decodeBedrockApiKey,
  GatewayBedrockConfigSchema,
} from "@/src/features/ai-gateway/server/provider/bedrock";
import {
  GatewayVertexConfigSchema,
  getVertexAccessToken,
  vertexOpenAICompatibleBaseUrl,
} from "@/src/features/ai-gateway/server/provider/vertex";
import { GatewayResolveRateLimitsSchema } from "@/src/features/ai-gateway/types/gatewayRateLimit";
import { GATEWAY_GUARDRAIL_TARGETS } from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import {
  GATEWAY_PROVIDER_IDS,
  GATEWAY_PROVIDER_NAMES,
} from "@/src/features/ai-gateway/constants/gatewayProviders";
import {
  GATEWAY_VIRTUAL_MODEL_MAX_STEP_TARGETS,
  GATEWAY_VIRTUAL_MODEL_MAX_STEPS,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { GatewayReasoningLevelSchema } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import {
  GatewayVirtualModelStepStrategySchema,
  GatewayVirtualModelStoredConfigSchema,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";

export { gatewayApiFormats };

export type GatewayApiFormat = (typeof gatewayApiFormats)[number];
export type GatewayProviderName = (typeof GATEWAY_PROVIDER_NAMES)[number];

export const GatewayApiFormatSchema = z.enum(gatewayApiFormats);
const metadataValueSchema = z.union([z.string(), z.number(), z.boolean()]);
export const GatewayMetadataSchema = z.record(z.string(), metadataValueSchema);
export type GatewayMetadata = z.infer<typeof GatewayMetadataSchema>;

// Bedrock keeps its region, Vertex AI its location, and Alibaba Cloud its
// region and optional workspace ID; other providers have no config.
export const GatewayProviderConfigSchema = z.union([
  GatewayBedrockConfigSchema,
  GatewayVertexConfigSchema,
  GatewayAlibabaCloudConfigSchema,
]);
export type GatewayProviderConfig = z.infer<typeof GatewayProviderConfigSchema>;

export type GatewayProviderId = (typeof GATEWAY_PROVIDER_IDS)[number];

/** Also the cached shape, so resolve passes the request's limits through unchanged. */
export const GatewayResolveSpendLimitsSchema = z.array(
  z
    .object({
      id: z.string(),
      // Resolve returns only the limits that apply to the request. A gateway
      // older than `group` or `organization` rejects it, so deploy the gateway first.
      scope: z.enum(["api_key", "user", "group", "organization"]),
      interval: z.enum(["daily", "weekly", "monthly", "total"]),
      limit_usd: z.number(),
      // Unix milliseconds; part of the gateway's usage counter key.
      counting_started_at: z.number().int().nonnegative(),
      // Unix milliseconds; set on a default limit when its key or user is younger
      // than the default. No spend can predate it, so the gateway skips restoring
      // a counter that is missing because it was never written.
      active_since: z.number().int().nonnegative().optional(),
      // Usage percentages that trigger email alerts, in ascending order.
      alert_thresholds: z.array(z.number().int().min(1).max(100)),
    })
    .strict(),
);

const GatewayResolveGuardrailActionSchema = z.enum([
  "block",
  "log",
  "redact",
  "enforce",
]);
export type GatewayResolveGuardrailAction = z.infer<
  typeof GatewayResolveGuardrailActionSchema
>;

const GatewayResolveGuardrailScopeSchema = z.enum([
  "last_turn",
  "entire_input",
]);

/** Absent on model calls before version 3, which list request and response guardrails separately. */
const GatewayResolveGuardrailRunsOnSchema = z
  .array(z.enum(["request", "response"]))
  .min(1);

// Required on every cached guardrail so entries written by older pods without `targets` are refetched.
const GatewayCachedGuardrailTargetsSchema = z.array(
  z.enum(GATEWAY_GUARDRAIL_TARGETS),
);

const GatewayRegexResolveGuardrailSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    type: z.literal("regex"),
    action: GatewayResolveGuardrailActionSchema,
    scope: GatewayResolveGuardrailScopeSchema.optional(),
    runs_on: GatewayResolveGuardrailRunsOnSchema.optional(),
    // Regex patterns; the guardrail matches when any of them does.
    patterns: z.array(z.string()),
    redaction_label: z.string().min(1).optional(),
  })
  .strict();

const GatewayFailClosedResolveGuardrailSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    type: z.literal("fail_closed"),
    action: GatewayResolveGuardrailActionSchema,
    scope: GatewayResolveGuardrailScopeSchema.optional(),
    runs_on: GatewayResolveGuardrailRunsOnSchema.optional(),
    // Sent empty so gateways predating external guardrails decode and skip it.
    patterns: z.tuple([]),
  })
  .strict();

const GatewayRegexCachedGuardrailSchema =
  GatewayRegexResolveGuardrailSchema.omit({ scope: true, runs_on: true })
    .extend({ targets: GatewayCachedGuardrailTargetsSchema })
    .strict();

const GatewayFailClosedCachedGuardrailSchema =
  GatewayFailClosedResolveGuardrailSchema.omit({ scope: true, runs_on: true })
    .extend({ targets: GatewayCachedGuardrailTargetsSchema })
    .strict();

const GatewayResolveAwsSigV4AuthSchema = z
  .object({
    type: z.literal("aws-sigv4"),
    access_key_id: z.string(),
    secret_access_key: z.string(),
    session_token: z.string().optional(),
    region: z.string(),
    service: z.literal("bedrock"),
  })
  .strict();

const GatewayDecisionModelWireQuestionSchema = z
  .object({
    name: z.string().min(1),
    instructions: z.string().min(1),
    threshold: z.number().min(0).max(1),
  })
  .strict();

/**
 * Cached shape in Redis: external guardrail credentials stay encrypted until
 * `/resolve` builds the response, matching provider connections.
 */
export const GatewayCachedGuardrailsSchema = z.array(
  z.discriminatedUnion("type", [
    GatewayRegexCachedGuardrailSchema,
    GatewayFailClosedCachedGuardrailSchema,
    z
      .object({
        id: z.string(),
        name: z.string(),
        type: z.literal("bedrock"),
        action: GatewayResolveGuardrailActionSchema,
        targets: GatewayCachedGuardrailTargetsSchema,
        guardrail_id: z.string(),
        guardrail_version: z.string(),
        region: z.string(),
        encrypted_credential: z.string(),
        encrypted_external_id: z.string().nullable().optional(),
      })
      .strict(),
    z
      .object({
        id: z.string(),
        name: z.string(),
        type: z.literal("openai_moderation"),
        action: GatewayResolveGuardrailActionSchema,
        targets: GatewayCachedGuardrailTargetsSchema,
        region: z.string(),
        encrypted_credential: z.string(),
      })
      .strict(),
    z
      .object({
        id: z.string(),
        name: z.string(),
        type: z.literal("lakera"),
        action: GatewayResolveGuardrailActionSchema,
        targets: GatewayCachedGuardrailTargetsSchema,
        region: z.string(),
        project_id: z.string().optional(),
        encrypted_credential: z.string(),
      })
      .strict(),
    z
      .object({
        id: z.string(),
        name: z.string(),
        type: z.literal("decision_model"),
        action: GatewayResolveGuardrailActionSchema,
        targets: GatewayCachedGuardrailTargetsSchema,
        provider: z.enum(GATEWAY_PROVIDER_IDS),
        base_url: z.url(),
        model: z.string(),
        questions: z.array(GatewayDecisionModelWireQuestionSchema).min(1),
        encrypted_credential: z.string(),
        encrypted_extra_headers: z.string().nullable().optional(),
      })
      .strict(),
  ]),
);
export type GatewayCachedGuardrails = z.infer<
  typeof GatewayCachedGuardrailsSchema
>;

/** Wire shape sent from `/resolve` to `ai-gateway`. */
export const GatewayResolveGuardrailsSchema = z.array(
  z.discriminatedUnion("type", [
    GatewayRegexResolveGuardrailSchema,
    GatewayFailClosedResolveGuardrailSchema,
    z
      .object({
        id: z.string(),
        name: z.string(),
        type: z.literal("bedrock"),
        action: GatewayResolveGuardrailActionSchema,
        scope: GatewayResolveGuardrailScopeSchema.optional(),
        runs_on: GatewayResolveGuardrailRunsOnSchema.optional(),
        // Sent empty so gateways predating external guardrails decode and skip it.
        patterns: z.tuple([]),
        guardrail_id: z.string(),
        guardrail_version: z.string(),
        region: z.string(),
        api_key: z.string().optional(),
        auth: GatewayResolveAwsSigV4AuthSchema.optional(),
      })
      .strict(),
    z
      .object({
        id: z.string(),
        name: z.string(),
        type: z.literal("openai_moderation"),
        action: GatewayResolveGuardrailActionSchema,
        scope: GatewayResolveGuardrailScopeSchema.optional(),
        runs_on: GatewayResolveGuardrailRunsOnSchema.optional(),
        // Sent empty so gateways predating external guardrails decode and skip it.
        patterns: z.tuple([]),
        region: z.string(),
        api_key: z.string(),
      })
      .strict(),
    z
      .object({
        id: z.string(),
        name: z.string(),
        type: z.literal("lakera"),
        action: GatewayResolveGuardrailActionSchema,
        scope: GatewayResolveGuardrailScopeSchema.optional(),
        runs_on: GatewayResolveGuardrailRunsOnSchema.optional(),
        // Sent empty so gateways predating external guardrails decode and skip it.
        patterns: z.tuple([]),
        region: z.string(),
        project_id: z.string().optional(),
        api_key: z.string(),
      })
      .strict(),
    z
      .object({
        id: z.string(),
        name: z.string(),
        type: z.literal("decision_model"),
        action: GatewayResolveGuardrailActionSchema,
        scope: GatewayResolveGuardrailScopeSchema.optional(),
        runs_on: GatewayResolveGuardrailRunsOnSchema.optional(),
        // Sent empty so gateways predating external guardrails decode and skip it.
        patterns: z.tuple([]),
        provider: z.enum(GATEWAY_PROVIDER_IDS),
        base_url: z.url(),
        model: z.string(),
        questions: z.array(GatewayDecisionModelWireQuestionSchema).min(1),
        api_key: z.string(),
        extra_headers: z.record(z.string(), z.string()).optional(),
      })
      .strict(),
  ]),
);
export type GatewayResolveGuardrails = z.infer<
  typeof GatewayResolveGuardrailsSchema
>;

export const MAX_GATEWAY_RESOLVE_VERSION = 3;
export type GatewayResolveVersion = 1 | 2 | 3;

export const GatewayResolveUserGroupsSchema = z.array(
  z.object({ id: z.string(), name: z.string() }).strict(),
);

const GatewayResolveConnectionSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    provider: z.enum(GATEWAY_PROVIDER_IDS),
    provider_model: z.string(),
    api_format: GatewayApiFormatSchema,
    base_url: z.url(),
    extra_headers: z.record(z.string(), z.string()),
    auth: z.union([
      z.object({ type: z.literal("Bearer"), token: z.string() }).strict(),
      z
        .object({
          type: z.literal("x-api-key"),
          header: z.literal("x-api-key"),
          value: z.string(),
        })
        .strict(),
      GatewayResolveAwsSigV4AuthSchema,
    ]),
  })
  .strict();
export type GatewayResolveConnection = z.infer<
  typeof GatewayResolveConnectionSchema
>;

const GatewayResolvePricingSchema = z
  .object({
    model_id: z.string(),
    tiers: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          is_default: z.boolean(),
          priority: z.number().int(),
          conditions: z.array(
            z.union([
              z
                .object({
                  usage_detail_pattern: z.string(),
                  operator: PricingTierUsageConditionSchema.shape.operator,
                  value: z.number(),
                  case_sensitive: z.boolean(),
                })
                .strict(),
              z
                .object({
                  source: PricingTierAttributeConditionSchema.shape.source,
                  key: z.string(),
                  values: z.array(z.string()),
                })
                .strict(),
            ]),
          ),
          prices: z.record(z.string(), z.number()),
        })
        .strict(),
    ),
  })
  .strict()
  .nullable();
export type GatewayResolvePricing = z.infer<typeof GatewayResolvePricingSchema>;

const GatewayResolveVirtualModelSchema = z
  .object({
    id: z.string(),
    slug: z.string(),
  })
  .strict();

const GatewayResolveTargetRequestConfigSchema = z
  .object({
    override_params: GatewayVirtualModelStoredConfigSchema.shape.overrideParams,
    drop_params: GatewayVirtualModelStoredConfigSchema.shape.dropParams,
    timeout_ms: GatewayVirtualModelStoredConfigSchema.shape.timeoutMs,
    retries: GatewayVirtualModelStoredConfigSchema.shape.retries,
    headers: z
      .object({
        set: z.record(z.string(), z.string()).optional(),
        remove: z.array(z.string()).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type GatewayResolveTargetRequestConfig = z.infer<
  typeof GatewayResolveTargetRequestConfigSchema
>;

const GatewayResolveTargetSchema = z
  .object({
    connection: GatewayResolveConnectionSchema,
    pricing: GatewayResolvePricingSchema,
    weight: z.number().int().min(1),
    request_config: GatewayResolveTargetRequestConfigSchema.optional(),
  })
  .strict();

const GatewayResolveStepsSchema = z
  .array(
    z
      .object({
        strategy: GatewayVirtualModelStepStrategySchema,
        targets: z
          .array(GatewayResolveTargetSchema)
          .min(1)
          .max(GATEWAY_VIRTUAL_MODEL_MAX_STEP_TARGETS),
      })
      .strict(),
  )
  .min(1)
  .max(GATEWAY_VIRTUAL_MODEL_MAX_STEPS);
export type GatewayResolveSteps = z.infer<typeof GatewayResolveStepsSchema>;

export const GatewayResolveBaseAttributionSchema = z
  .object({
    organization_id: z.string(),
    // Null only in "none" mode, which needs no ingestion project.
    project_id: z.string().nullable(),
    key_id: z.string(),
    // The bound user is the key's owner. Null for keys created before
    // keys were bound to users.
    user_id: z.string().nullable(),
    key_name: z.string().nullable(),
    user_name: z.string().nullable(),
    user_email: z.string().nullable(),
    user_groups: GatewayResolveUserGroupsSchema,
    key_metadata: GatewayMetadataSchema,
  })
  .strict();

export const gatewayResolveIngestionFields = {
  ingestion_mode: z.enum(["none", "usage", "full"]),
  // Null exactly in "none" mode: nothing is delivered, so no grant is minted.
  ingestion: z
    .object({
      access_token: z.string(),
      token_type: z.literal("Bearer"),
      expires_at: z.number().int().positive(),
    })
    .strict()
    .nullable(),
};

const GatewayRequestLimitsSchema = z
  .object({
    allow_fast_mode: z.boolean(),
    max_reasoning_level: GatewayReasoningLevelSchema.nullable(),
  })
  .strict();

const gatewayResolveResponseBaseFields = {
  attribution: GatewayResolveBaseAttributionSchema.extend({
    provider_connection_id: z.string(),
  }).strict(),
  ...gatewayResolveIngestionFields,
  // Empty in "none" mode, where spend is not recorded.
  spend_limits: GatewayResolveSpendLimitsSchema,
  // Checked by the gateway on requests in every ingestion mode, including "none".
  // Gateways predating rate_limits ignore this field, so deploy the gateway first.
  rate_limits: GatewayResolveRateLimitsSchema,
  // Checked by the gateway on requests in every ingestion mode. A gateway
  // without guardrail support ignores this field, so deploy the gateway first.
  guardrails: GatewayResolveGuardrailsSchema,
  // Checked by the gateway on provider responses. Sent separately from
  // `guardrails` so gateways predating response guardrails ignore it instead
  // of evaluating output-only guardrails on incoming requests.
  response_guardrails: GatewayResolveGuardrailsSchema,
  // Checked by the gateway on incoming inference request bodies. Gateways
  // predating request_limits ignore this field, so deploy the gateway first.
  request_limits: GatewayRequestLimitsSchema,
};

const GatewayResolveResponseV1Schema = z
  .object({
    version: z.literal(1),
    connection: GatewayResolveConnectionSchema,
    ...gatewayResolveResponseBaseFields,
    // Prices of the model the request is priced with; null without spend
    // limits or when no model in the ingestion project matches.
    pricing: GatewayResolvePricingSchema,
  })
  .strict();

const GatewayResolveResponseV2Schema = z
  .object({
    version: z.literal(2),
    ...gatewayResolveResponseBaseFields,
    // Unified ordered routing steps for both direct (1 step, 1 target) and
    // virtual model (`route:<slug>`) requests, with optional per-target
    // `request_config` ignored by older gateway pods.
    steps: GatewayResolveStepsSchema,
    // Present only for virtual model (`route:<slug>`) requests.
    virtual_model: GatewayResolveVirtualModelSchema.optional(),
  })
  .strict();

// Lists each guardrail once in `guardrails`, with `runs_on` naming the checked sides.
const GatewayResolveResponseV3Schema = GatewayResolveResponseV2Schema.omit({
  response_guardrails: true,
})
  .extend({ version: z.literal(3) })
  .strict();

export const GatewayResolveResponseSchema = z.discriminatedUnion("version", [
  GatewayResolveResponseV1Schema,
  GatewayResolveResponseV2Schema,
  GatewayResolveResponseV3Schema,
]);
export type GatewayResolveResponseV1 = z.infer<
  typeof GatewayResolveResponseV1Schema
>;
export type GatewayResolveResponseV2 = z.infer<
  typeof GatewayResolveResponseV2Schema
>;
export type GatewayResolveResponse = z.infer<
  typeof GatewayResolveResponseSchema
>;

export const GatewayModelsResponseSchema = z
  .object({
    data: z.array(
      z
        .object({
          id: z.string(),
          provider: z.enum(GATEWAY_PROVIDER_NAMES),
          canonicalSlug: z.string(),
          displayName: z.string(),
          createdAt: z.iso.datetime(),
          // Set when the model is usable by a client that needs the Responses
          // API and tools, such as Codex. Gateways without a Codex model list
          // ignore it, so either side can deploy first.
          responses: z
            .object({
              // The provider models behind the entry, several for a virtual model.
              targets: z.array(
                z
                  .object({
                    provider: z.enum(GATEWAY_PROVIDER_NAMES),
                    model: z.string(),
                    reasoningLevels: z.array(z.string()).optional(),
                    defaultReasoningLevel: z.string().optional(),
                  })
                  .strict(),
              ),
              requestLimits: GatewayRequestLimitsSchema,
            })
            .strict()
            .optional(),
        })
        .strict(),
    ),
    // Set when an OpenAI connection may serve more models than `data` lists.
    openAiListingIncomplete: z.boolean().optional(),
  })
  .strict();

type ProviderDefinition = {
  baseUrl: string;
  modelsPath: string;
  authType: "bearer" | "x-api-key";
  // How a new key is checked: a GET that fails only for a bad key without
  // depending on a specific model. `usable` rejects keys or responses the
  // GET reports as unusable despite a 2xx.
  credentialCheck: {
    path: string;
    usable?: (body: unknown) => boolean;
  };
  apiFormats: readonly GatewayApiFormat[];
};

type HostedGatewayProviderName = Exclude<
  GatewayProviderName,
  "BEDROCK" | "AZURE" | "VERTEX" | "ALIBABA_CLOUD"
>;
type GatewayUpstream = Pick<ProviderDefinition, "baseUrl" | "authType">;

const PROVIDER_REGISTRY: Record<HostedGatewayProviderName, ProviderDefinition> =
  {
    OPENAI: {
      baseUrl: "https://api.openai.com/v1",
      modelsPath: "/models",
      authType: "bearer",
      credentialCheck: { path: "/models", usable: isModelListResponse },
      apiFormats: [
        "openai.responses",
        "openai.chat-completions",
        "openai.decisions",
        "openai.embeddings",
      ],
    },
    ANTHROPIC: {
      baseUrl: "https://api.anthropic.com/v1",
      modelsPath: "/models",
      authType: "x-api-key",
      credentialCheck: { path: "/models", usable: isModelListResponse },
      apiFormats: ["anthropic.messages"],
    },
    // OpenRouter takes a Bearer key on every format, including Anthropic Messages.
    // Its Decisions endpoint is an alpha with its own request shape, so it is not routed.
    OPENROUTER: {
      baseUrl: "https://openrouter.ai/api/v1",
      modelsPath: "/models/user",
      authType: "bearer",
      // A test completion fails for valid keys whose credits, data policy or
      // provider preferences exclude the test model.
      credentialCheck: { path: "/key" },
      apiFormats: [
        "openai.responses",
        "openai.chat-completions",
        "openai.embeddings",
        "anthropic.messages",
      ],
    },
    // xAI's Anthropic Messages compatibility is deprecated, so only the OpenAI
    // formats are routed.
    XAI: {
      baseUrl: "https://api.x.ai/v1",
      modelsPath: "/language-models",
      authType: "bearer",
      // A test completion fails for valid keys without credits or whose model
      // ACLs exclude the test model.
      credentialCheck: { path: "/api-key", usable: isUsableXaiKey },
      apiFormats: ["openai.responses", "openai.chat-completions"],
    },
    // Vercel takes a Bearer key on every format, including Anthropic Messages.
    VERCEL: {
      baseUrl: "https://ai-gateway.vercel.sh/v1",
      // Annotates each model with its eligibility under the team's allowlists
      // and routing rules.
      modelsPath: "/models?include_availability",
      authType: "bearer",
      // A test completion fails for valid keys without credits or whose team
      // allowlists exclude the test model.
      credentialCheck: { path: "/credits" },
      apiFormats: gatewayApiFormats,
    },
    // Gemini API's OpenAI-compatible endpoint, which has no Responses route:
    // https://ai.google.dev/gemini-api/docs/openai
    GOOGLE_AI_STUDIO: {
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      modelsPath: "/models",
      authType: "bearer",
      // A test completion fails for valid keys whose project lacks access to
      // or quota for the test model.
      credentialCheck: { path: "/models" },
      apiFormats: ["openai.chat-completions", "openai.embeddings"],
    },
  };

export function getGatewayProviderDefinition(
  provider: HostedGatewayProviderName,
): ProviderDefinition {
  return PROVIDER_REGISTRY[provider];
}

export function providerSupportsApiFormat(
  provider: GatewayProviderName,
  apiFormat: GatewayApiFormat,
): boolean {
  if (provider === "BEDROCK") {
    return (
      apiFormat !== "openai.decisions" && apiFormat !== "openai.embeddings"
    );
  }
  if (provider === "AZURE" || provider === "ALIBABA_CLOUD") {
    return apiFormat !== "openai.decisions";
  }
  if (provider === "VERTEX") return apiFormat === "openai.chat-completions";
  return PROVIDER_REGISTRY[provider].apiFormats.includes(apiFormat);
}

// Bedrock, Azure and Alibaba Cloud serve each supported API format natively
// under its own path and auth header. Vertex AI serves Chat Completions on an
// OpenAI-compatible endpoint of the key's project in the connection's location.
// Throws if a Bedrock, Vertex AI or Alibaba Cloud connection has no valid
// config or an Azure connection has no endpoint. OpenAI, Anthropic and
// OpenRouter connections may override the official base URL; other providers
// never store one.
export function getGatewayUpstream(params: {
  provider: GatewayProviderName;
  apiFormat: GatewayApiFormat;
  config: unknown;
  baseURL: string | null;
  /** The stored credential, decrypted. */
  credential: string;
}): GatewayUpstream {
  if (params.provider === "AZURE") {
    if (!params.baseURL) throw new Error("Azure connection has no endpoint.");
    const origin = new URL(params.baseURL).origin;
    if (isGatewayAzureEntraCredential(params.credential)) {
      return {
        baseUrl:
          params.apiFormat === "anthropic.messages"
            ? `${origin}/anthropic/v1`
            : `${origin}/openai/v1`,
        authType: "bearer",
      };
    }
    return getPerFormatUpstream(origin, params.apiFormat);
  }
  if (params.provider === "VERTEX") {
    return {
      baseUrl: vertexOpenAICompatibleBaseUrl({
        config: GatewayVertexConfigSchema.parse(params.config),
        credential: params.credential,
      }),
      authType: "bearer",
    };
  }
  if (params.provider === "ALIBABA_CLOUD") {
    const origin = alibabaCloudOrigin(
      GatewayAlibabaCloudConfigSchema.parse(params.config),
    );
    if (params.apiFormat === "anthropic.messages") {
      return { baseUrl: `${origin}/apps/anthropic/v1`, authType: "x-api-key" };
    }
    return { baseUrl: `${origin}/compatible-mode/v1`, authType: "bearer" };
  }
  if (params.provider !== "BEDROCK") {
    const { baseUrl, authType } = PROVIDER_REGISTRY[params.provider];
    return { baseUrl: params.baseURL ?? baseUrl, authType };
  }

  const origin = bedrockRuntimeOrigin(
    GatewayBedrockConfigSchema.parse(params.config),
  );
  return getPerFormatUpstream(origin, params.apiFormat);
}

function getPerFormatUpstream(
  origin: string,
  apiFormat: GatewayApiFormat,
): GatewayUpstream {
  if (apiFormat === "anthropic.messages") {
    return { baseUrl: `${origin}/anthropic/v1`, authType: "x-api-key" };
  }
  return { baseUrl: `${origin}/openai/v1`, authType: "bearer" };
}

/** The secret sent upstream for a decrypted stored credential. Vertex AI and Azure Entra ID credentials are exchanged for an access token. */
export async function getGatewayUpstreamSecret(params: {
  provider: GatewayProviderName;
  credential: string;
  baseURL?: string | null;
}): Promise<string> {
  if (params.provider === "BEDROCK") {
    return decodeBedrockApiKey(params.credential);
  }
  if (params.provider === "VERTEX") {
    return getVertexAccessToken(params.credential);
  }
  if (params.provider === "AZURE") {
    return getGatewayAzureAccessToken({
      credential: params.credential,
      baseURL: params.baseURL ?? null,
    });
  }
  return params.credential;
}

const modelListSchema = z.object({
  data: z.array(z.unknown()),
});

// Rejects non-API 2xx responses (e.g. HTML from a misconfigured custom base URL)
// while accepting both OpenAI- and Anthropic-shaped `/models` responses.
function isModelListResponse(body: unknown): boolean {
  return modelListSchema.safeParse(body).success;
}

const xaiApiKeySchema = z.object({
  api_key_blocked: z.boolean(),
  api_key_disabled: z.boolean(),
  team_blocked: z.boolean(),
});

// xAI answers 200 for disabled or blocked keys and reports their state in the body.
function isUsableXaiKey(body: unknown): boolean {
  const key = xaiApiKeySchema.safeParse(body);
  return (
    key.success &&
    !key.data.api_key_blocked &&
    !key.data.api_key_disabled &&
    !key.data.team_blocked
  );
}
