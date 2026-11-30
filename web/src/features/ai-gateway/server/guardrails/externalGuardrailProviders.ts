import { parseBedrockIamRole } from "@langfuse/shared";
import { decrypt } from "@langfuse/shared/encryption";
import { decryptAndParseExtraHeaders } from "@langfuse/shared/src/server";
import type { z } from "zod/v4";

import { isGatewayModelAllowed } from "@/src/features/ai-gateway/fns/isGatewayModelAllowed";
import { toGatewayAllowedModelsSet } from "@/src/features/ai-gateway/fns/toGatewayAllowedModelsSet";
import { formatDecisionModelPredicateInstructions } from "@/src/fns/formatDecisionModelPredicateInstructions";
import {
  decodeBedrockStoredCredential,
  encodeBedrockCredential,
  resolveGatewayBedrockExternalId,
  resolveGatewayBedrockGuardrailAuth,
} from "@/src/features/ai-gateway/server/provider/bedrock";
import {
  getGatewayUpstream,
  providerSupportsApiFormat,
  type GatewayCachedGuardrails,
  type GatewayProviderId,
  type GatewayProviderName,
  type GatewayResolveGuardrails,
} from "@/src/features/ai-gateway/server/provider/registry";
import {
  GATEWAY_EXTERNAL_GUARDRAIL_CONFIG_SCHEMAS,
  type GatewayExternalGuardrailType,
} from "@/src/features/ai-gateway/types/gatewayGuardrail";

type CachedExternalGuardrail = Exclude<
  GatewayCachedGuardrails[number],
  { type: "regex" | "fail_closed" }
>;

type GatewayExternalType = CachedExternalGuardrail["type"];

/** The provider fields a cached guardrail carries besides the common ones. */
type CachedExternalFields<T extends GatewayExternalType> = Omit<
  Extract<CachedExternalGuardrail, { type: T }>,
  "id" | "name" | "type" | "action" | "scope" | "encrypted_credential"
>;

export type ExternalGuardrailCredentialPrepParams = {
  organizationId: string;
  config: unknown;
  credential: string;
  externalIdNonce?: string;
  storedExternalId?: string | null;
};

export type ResolvedGuardrailConnection = {
  id: string;
  provider: GatewayProviderName;
  baseURL: string | null;
  config: unknown;
  allowedModels: string[] | null;
  encryptedCredential: string;
  extraHeaders: string | null;
};

/**
 * Pure control-plane config parsing, `/resolve` serialization, and credential
 * encoding per external guardrail provider. Adding a provider means adding a
 * config schema, a gateway type, an entry here, and its validation handler in
 * `GatewayGuardrailService`.
 */
export const EXTERNAL_GUARDRAIL_PROVIDERS = {
  BEDROCK: externalGuardrailProvider({
    gatewayType: "bedrock",
    configSchema: GATEWAY_EXTERNAL_GUARDRAIL_CONFIG_SCHEMAS.BEDROCK,
    toCachedFields: (config, externalId) => ({
      guardrail_id: config.guardrailId,
      guardrail_version: config.guardrailVersion,
      region: config.region,
      ...(externalId ? { encrypted_external_id: externalId } : {}),
    }),
    // Same shape as LLM connections so IAM role and API key share the column.
    encodeCredential: encodeBedrockCredential,
    decodeCredential: decodeBedrockStoredCredential,
    prepareExternalId: ({ config, ...params }) =>
      resolveGatewayBedrockExternalId({
        ...params,
        region: config.region,
      }),
    normalizeStoredConfig: (config, credential, existingConfig) => {
      if (credential !== undefined) {
        const iamRole = parseBedrockIamRole(credential);
        const { roleArn: _, ...base } = config;
        return iamRole ? { ...base, roleArn: iamRole.roleArn } : base;
      }
      const { roleArn: _, ...base } = config;
      return existingConfig?.roleArn
        ? { ...base, roleArn: existingConfig.roleArn }
        : base;
    },
  }),
  OPENAI_MODERATION: externalGuardrailProvider({
    gatewayType: "openai_moderation",
    configSchema: GATEWAY_EXTERNAL_GUARDRAIL_CONFIG_SCHEMAS.OPENAI_MODERATION,
    toCachedFields: (config) => ({
      region: config.region,
    }),
  }),
  LAKERA: externalGuardrailProvider({
    gatewayType: "lakera",
    configSchema: GATEWAY_EXTERNAL_GUARDRAIL_CONFIG_SCHEMAS.LAKERA,
    toCachedFields: (config) => ({
      region: config.region,
      ...(config.projectId ? { project_id: config.projectId } : {}),
    }),
  }),
  DECISION_MODEL: connectionExternalGuardrailProvider({
    gatewayType: "decision_model",
    configSchema: GATEWAY_EXTERNAL_GUARDRAIL_CONFIG_SCHEMAS.DECISION_MODEL,
    getConnectionId: (config) => config.connectionId,
    toCachedFields: (config, connection) => {
      if (!providerSupportsApiFormat(connection.provider, "openai.decisions")) {
        return null;
      }
      if (
        !isGatewayModelAllowed(
          toGatewayAllowedModelsSet(connection.allowedModels),
          config.model,
        )
      ) {
        return null;
      }
      const upstream = getGatewayUpstream({
        provider: connection.provider,
        apiFormat: "openai.decisions",
        config: connection.config,
        baseURL: connection.baseURL,
        credential: "",
      });
      return {
        provider: connection.provider.toLowerCase() as GatewayProviderId,
        base_url: upstream.baseUrl,
        model: config.model,
        questions: config.questions.map((question) => ({
          name: question.id,
          instructions: formatDecisionModelPredicateInstructions(
            question.question,
            question.criteria,
          ),
          threshold: question.threshold,
        })),
        ...(connection.extraHeaders
          ? { encrypted_extra_headers: connection.extraHeaders }
          : {}),
      };
    },
  }),
} satisfies Record<GatewayExternalGuardrailType, unknown>;

/** Resolves a cached external guardrail into its `/resolve` wire entry. */
export async function resolveCachedExternalGuardrail(
  guardrail: CachedExternalGuardrail,
  organizationId: string,
): Promise<GatewayResolveGuardrails[number]> {
  if (guardrail.type === "bedrock") {
    const {
      scope: _,
      encrypted_credential,
      encrypted_external_id,
      ...fields
    } = guardrail;
    const authFields = await resolveGatewayBedrockGuardrailAuth({
      organizationId,
      region: guardrail.region,
      decryptedCredential: decrypt(encrypted_credential),
      encryptedExternalId: encrypted_external_id,
    });
    return {
      ...fields,
      patterns: [] as [],
      ...authFields,
    };
  }
  if (guardrail.type === "decision_model") {
    const {
      scope: _,
      encrypted_credential,
      encrypted_extra_headers,
      ...fields
    } = guardrail;
    const extraHeaders = decryptAndParseExtraHeaders(
      encrypted_extra_headers ?? null,
    );
    return {
      ...fields,
      patterns: [] as [],
      api_key: decrypt(encrypted_credential),
      ...(extraHeaders && Object.keys(extraHeaders).length > 0
        ? { extra_headers: extraHeaders }
        : {}),
    };
  }
  const { scope: _, encrypted_credential, ...fields } = guardrail;
  const provider = Object.values(EXTERNAL_GUARDRAIL_PROVIDERS).find(
    (candidate) => candidate.gatewayType === guardrail.type,
  );
  const decrypted = decrypt(encrypted_credential);
  return {
    ...fields,
    patterns: [] as [],
    api_key: provider ? provider.decodeCredential(decrypted) : decrypted,
  };
}

/**
 * Wraps one API-key-backed provider's typed operations behind signatures that
 * take stored or validated input as `unknown`, so callers can use any provider
 * through the same calls.
 */
function externalGuardrailProvider<
  Type extends Exclude<GatewayExternalType, "decision_model">,
  Schema extends z.ZodType<object>,
>(definition: {
  /** The guardrail `type` the gateway reads from `/resolve`. */
  gatewayType: Type;
  configSchema: Schema;
  toCachedFields: (
    config: z.output<Schema>,
    externalId?: string | null,
  ) => CachedExternalFields<Type>;
  encodeCredential?: (apiKey: string) => string;
  decodeCredential?: (credential: string) => string;
  prepareExternalId?: (
    params: Omit<ExternalGuardrailCredentialPrepParams, "config"> & {
      config: z.output<Schema>;
    },
  ) => string | undefined;
  normalizeStoredConfig?: (
    config: z.output<Schema>,
    credential: string | undefined,
    existingConfig: z.output<Schema> | null,
  ) => z.output<Schema>;
}) {
  const parseConfig = (config: unknown): z.output<Schema> | null => {
    const parsed = definition.configSchema.safeParse(config);
    return parsed.success ? parsed.data : null;
  };
  return {
    gatewayType: definition.gatewayType,
    usesGatewayConnection: false as const,
    parseConfig,
    /** Parses router-validated input into the config to store. */
    requireConfig: (
      config: unknown,
      credential?: string,
      existingConfig?: unknown,
    ): z.output<Schema> => {
      const parsed = definition.configSchema.parse(config);
      return definition.normalizeStoredConfig
        ? definition.normalizeStoredConfig(
            parsed,
            credential,
            existingConfig !== undefined ? parseConfig(existingConfig) : null,
          )
        : parsed;
    },
    getConnectionId: (_config: unknown): string | null => null,
    /** Cached `/resolve` fields of a stored config, or `null` when it no longer parses. */
    toCachedFields: (config: unknown, externalId?: string | null) => {
      const parsed = parseConfig(config);
      return parsed === null
        ? null
        : {
            type: definition.gatewayType,
            ...definition.toCachedFields(parsed, externalId),
          };
    },
    isSameConfig: (stored: unknown, next: unknown) =>
      JSON.stringify(parseConfig(stored)) === JSON.stringify(parseConfig(next)),
    encodeCredential: definition.encodeCredential ?? identity,
    decodeCredential: definition.decodeCredential ?? identity,
    prepareExternalId: (params: ExternalGuardrailCredentialPrepParams) =>
      definition.prepareExternalId?.({
        ...params,
        config: definition.configSchema.parse(params.config),
      }),
  };
}

/**
 * Wraps one connection-backed provider's typed operations behind the same
 * uniform interface, reading credentials and endpoints from a gateway connection.
 */
function connectionExternalGuardrailProvider<
  Type extends Extract<GatewayExternalType, "decision_model">,
  Schema extends z.ZodType<object>,
>(definition: {
  gatewayType: Type;
  configSchema: Schema;
  getConnectionId: (config: z.output<Schema>) => string;
  toCachedFields: (
    config: z.output<Schema>,
    connection: ResolvedGuardrailConnection,
  ) => CachedExternalFields<Type> | null;
}) {
  const parseConfig = (config: unknown): z.output<Schema> | null => {
    const parsed = definition.configSchema.safeParse(config);
    return parsed.success ? parsed.data : null;
  };
  return {
    gatewayType: definition.gatewayType,
    usesGatewayConnection: true as const,
    parseConfig,
    requireConfig: (config: unknown): z.output<Schema> =>
      definition.configSchema.parse(config),
    getConnectionId: (config: unknown): string | null => {
      const parsed = parseConfig(config);
      return parsed ? definition.getConnectionId(parsed) : null;
    },
    toCachedFieldsWithConnection: (
      config: unknown,
      connection: ResolvedGuardrailConnection | undefined,
    ) => {
      const parsed = parseConfig(config);
      if (parsed === null || !connection) return null;
      const fields = definition.toCachedFields(parsed, connection);
      return fields === null
        ? null
        : {
            type: definition.gatewayType,
            ...fields,
          };
    },
    isSameConfig: (stored: unknown, next: unknown) =>
      JSON.stringify(parseConfig(stored)) === JSON.stringify(parseConfig(next)),
    encodeCredential: identity,
    decodeCredential: identity,
  };
}

function identity(value: string) {
  return value;
}
