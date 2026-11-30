import { parseBedrockIamRole } from "@langfuse/shared";
import { decrypt } from "@langfuse/shared/encryption";
import type { z } from "zod/v4";

import { validateBedrockGuardrail } from "@/src/features/ai-gateway/server/guardrails/validateBedrockGuardrail";
import { validateLakeraGuardrail } from "@/src/features/ai-gateway/server/guardrails/validateLakeraGuardrail";
import { validateOpenAiModerationGuardrail } from "@/src/features/ai-gateway/server/guardrails/validateOpenAiModerationGuardrail";
import {
  decodeBedrockStoredCredential,
  encodeBedrockCredential,
  resolveGatewayBedrockExternalId,
  resolveGatewayBedrockGuardrailAuth,
} from "@/src/features/ai-gateway/server/provider/bedrock";
import type {
  GatewayCachedGuardrails,
  GatewayResolveGuardrails,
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

export type ExternalGuardrailValidationContext = {
  organizationId?: string;
  externalId?: string | null;
};

export type ExternalGuardrailCredentialPrepParams = {
  organizationId: string;
  config: unknown;
  credential: string;
  externalIdNonce?: string;
  storedExternalId?: string | null;
};

/**
 * Everything the control plane does per external guardrail provider. Adding a
 * provider means adding a config schema, a gateway type, and an entry here.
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
    validate: validateBedrockGuardrail,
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
    validate: validateOpenAiModerationGuardrail,
  }),
  LAKERA: externalGuardrailProvider({
    gatewayType: "lakera",
    configSchema: GATEWAY_EXTERNAL_GUARDRAIL_CONFIG_SCHEMAS.LAKERA,
    toCachedFields: (config) => ({
      region: config.region,
      ...(config.projectId ? { project_id: config.projectId } : {}),
    }),
    validate: validateLakeraGuardrail,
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
 * Wraps one provider's typed operations behind signatures that take stored or
 * validated input as `unknown`, so callers can use any provider through the
 * same calls.
 */
function externalGuardrailProvider<
  Type extends GatewayExternalType,
  Schema extends z.ZodType<object>,
>(definition: {
  /** The guardrail `type` the gateway reads from `/resolve`. */
  gatewayType: Type;
  configSchema: Schema;
  toCachedFields: (
    config: z.output<Schema>,
    externalId?: string | null,
  ) => CachedExternalFields<Type>;
  validate: (
    params: z.output<Schema> & {
      apiKey: string;
    } & ExternalGuardrailValidationContext,
  ) => Promise<void>;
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
    /** Checks `config` and `apiKey` against the provider; throws `ProviderCredentialRejectedError`. */
    validate: (
      config: unknown,
      apiKey: string,
      context?: ExternalGuardrailValidationContext,
    ) =>
      definition.validate({
        ...definition.configSchema.parse(config),
        apiKey,
        ...context,
      }),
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

function identity(value: string) {
  return value;
}
