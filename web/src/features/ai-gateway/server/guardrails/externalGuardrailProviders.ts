import { decrypt } from "@langfuse/shared/encryption";
import type { PrismaClient } from "@langfuse/shared/src/db";
import type { z } from "zod/v4";

import { validateBedrockGuardrail } from "@/src/features/ai-gateway/server/guardrails/validateBedrockGuardrail";
import { validateLakeraGuardrail } from "@/src/features/ai-gateway/server/guardrails/validateLakeraGuardrail";
import { validateOpenAiModerationGuardrail } from "@/src/features/ai-gateway/server/guardrails/validateOpenAiModerationGuardrail";
import {
  decodeBedrockStoredCredential,
  encodeBedrockCredential,
  type GatewayBedrockAuthSummary,
  resolveGatewayBedrockExternalId,
  resolveGatewayBedrockGuardrailAuth,
  summarizeGatewayBedrockCredential,
} from "@/src/features/ai-gateway/server/provider/bedrock";
import type {
  GatewayCachedGuardrails,
  GatewayResolveGuardrails,
} from "@/src/features/ai-gateway/server/provider/registry";
import {
  GATEWAY_EXTERNAL_GUARDRAIL_CONFIG_SCHEMAS,
  type GatewayExternalGuardrailType,
} from "@/src/features/ai-gateway/types/gatewayGuardrail";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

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
  session?: OrgAuthedContext["session"];
  externalIdNonce?: string;
  storedExternalId?: string | null;
  skipEntitlementCheck?: boolean;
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
    summarizeCredential: summarizeGatewayBedrockCredential,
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

/** Reads non-secret auth metadata (e.g. Bedrock IAM role ARN) for external guardrail rows. */
export async function readExternalGuardrailAuthSummaries(
  prisma: PrismaClient,
  organizationId: string,
  rows: ReadonlyArray<{ id: string; type: string }>,
): Promise<Map<string, GatewayBedrockAuthSummary>> {
  const summaryMap = new Map<string, GatewayBedrockAuthSummary>();
  const typesWithSummary = (
    Object.entries(EXTERNAL_GUARDRAIL_PROVIDERS) as Array<
      [
        GatewayExternalGuardrailType,
        (typeof EXTERNAL_GUARDRAIL_PROVIDERS)[GatewayExternalGuardrailType],
      ]
    >
  )
    .filter(([, provider]) => provider.hasAuthSummary)
    .map(([type]) => type);
  if (typesWithSummary.length === 0) return summaryMap;

  const ids = rows
    .filter((row) => (typesWithSummary as readonly string[]).includes(row.type))
    .map(({ id }) => id);
  if (ids.length === 0) return summaryMap;

  const credentials = await prisma.gatewayGuardrail.findMany({
    where: { organizationId, id: { in: ids } },
    select: { id: true, type: true, encryptedCredential: true },
  });
  for (const row of credentials) {
    if (!row.encryptedCredential) continue;
    const provider =
      EXTERNAL_GUARDRAIL_PROVIDERS[row.type as GatewayExternalGuardrailType];
    if (!provider) continue;
    try {
      const summary = provider.summarizeCredential(
        decrypt(row.encryptedCredential),
      );
      if (summary) summaryMap.set(row.id, summary);
    } catch {
      // Leave auth summary omitted if the stored secret cannot be decrypted.
    }
  }
  return summaryMap;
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
  summarizeCredential?: (
    credential: string,
  ) => GatewayBedrockAuthSummary | undefined;
}) {
  const parseConfig = (config: unknown): z.output<Schema> | null => {
    const parsed = definition.configSchema.safeParse(config);
    return parsed.success ? parsed.data : null;
  };
  return {
    gatewayType: definition.gatewayType,
    hasAuthSummary: Boolean(definition.summarizeCredential),
    parseConfig,
    /** Parses router-validated input into the config to store. */
    requireConfig: (config: unknown): z.output<Schema> =>
      definition.configSchema.parse(config),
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
    summarizeCredential: (credential: string) =>
      definition.summarizeCredential?.(credential),
  };
}

function identity(value: string) {
  return value;
}
