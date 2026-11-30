import {
  BedrockApiKeySchema,
  BedrockIamRoleSchema,
  ForbiddenError,
  InvalidRequestError,
  parseBedrockIamRole,
  ServiceUnavailableError,
} from "@langfuse/shared";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import type { PrismaClient } from "@langfuse/shared/src/db";
import {
  assertBedrockRolePartition,
  createGatewayBedrockRoleCredentialProvider,
  deriveBedrockExternalId,
  type GatewayBedrockRoleScope,
  signGatewayBedrockRequest,
} from "@langfuse/shared/src/server/ee/bedrockRoleAuth/bedrockRoleCredentials";
import { isAccessDeniedError } from "@langfuse/shared/src/server/ee/customerRoleAuth/customerRoleCredentials";
import { getCrossAccountRoleArn } from "@langfuse/shared/src/server/ee/storageRoleAuth/storageRoleCredentials";
import { z } from "zod/v4";

import { hasEntitlement } from "@/src/features/entitlements/server/hasEntitlement";
import { ProviderCredentialRejectedError } from "@/src/features/ai-gateway/server/provider/connection/ProviderCredentialRejectedError";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

// Kept in sync with the gateway's base URL check: the region becomes a DNS
// label of a fixed AWS host, so it must not be able to change the host.
const AWS_REGION_PATTERN = /^[a-z]{2}(-[a-z]+)+-[0-9]+$/;

export const GatewayBedrockConfigSchema = z
  .object({ region: z.string().regex(AWS_REGION_PATTERN) })
  .strict();
export type GatewayBedrockConfig = z.infer<typeof GatewayBedrockConfigSchema>;

export type GatewayBedrockAuthMethod = "api_key" | "iam_role";

export type ParsedGatewayBedrockCredential =
  | { type: "api_key"; apiKey: string }
  | { type: "iam_role"; roleArn: string };

export type GatewayBedrockAuthSummary = {
  bedrockAuthMethod: GatewayBedrockAuthMethod;
  bedrockRoleArn: string | null;
};

// Same shape as LLM connections so IAM role and API key credentials share the column.
export function encodeBedrockCredential(credential: string) {
  const iamRole = parseBedrockIamRole(credential);
  return iamRole
    ? JSON.stringify(BedrockIamRoleSchema.parse({ roleArn: iamRole.roleArn }))
    : JSON.stringify(BedrockApiKeySchema.parse({ apiKey: credential }));
}

export function decodeBedrockStoredCredential(credential: string) {
  const iamRole = parseBedrockIamRole(credential);
  return iamRole
    ? JSON.stringify(BedrockIamRoleSchema.parse({ roleArn: iamRole.roleArn }))
    : decodeBedrockApiKey(credential);
}

export function parseGatewayBedrockCredential(
  credential: string,
): ParsedGatewayBedrockCredential {
  const iamRole = parseBedrockIamRole(credential);
  if (iamRole) return { type: "iam_role", roleArn: iamRole.roleArn };
  return {
    type: "api_key",
    apiKey: BedrockApiKeySchema.parse(JSON.parse(credential)).apiKey,
  };
}

export function decodeBedrockApiKey(credential: string) {
  return BedrockApiKeySchema.parse(JSON.parse(credential)).apiKey;
}

export function summarizeGatewayBedrockCredential(
  credential: string,
): GatewayBedrockAuthSummary {
  const iamRole = parseBedrockIamRole(credential);
  return iamRole
    ? { bedrockAuthMethod: "iam_role", bedrockRoleArn: iamRole.roleArn }
    : { bedrockAuthMethod: "api_key", bedrockRoleArn: null };
}

export function bedrockRuntimeOrigin(config: GatewayBedrockConfig) {
  return `https://bedrock-runtime.${config.region}.amazonaws.com`;
}

export function bedrockControlPlaneOrigin(config: GatewayBedrockConfig) {
  return `https://bedrock.${config.region}.amazonaws.com`;
}

export function getGatewayBedrockIamRoleAuth(params: {
  organizationId: string;
  session: OrgAuthedContext["session"];
}) {
  const allowed = hasEntitlement({
    sessionUser: params.session.user,
    entitlement: "bedrock-iam-role-auth",
    orgId: params.organizationId,
  });
  return {
    crossAccountRoleArn: allowed ? getCrossAccountRoleArn() : null,
  };
}

export async function getGatewayBedrockExternalId(params: {
  prisma: PrismaClient;
  organizationId: string;
  session: OrgAuthedContext["session"];
  nonce: string;
  connectionId?: string;
  guardrailId?: string;
}) {
  const { crossAccountRoleArn } = getGatewayBedrockIamRoleAuth(params);
  if (!crossAccountRoleArn) {
    throw new ForbiddenError(
      "IAM role auth for Bedrock is not available here.",
    );
  }
  let stored: string | null | undefined;
  if (params.connectionId) {
    stored = (
      await params.prisma.gatewayAiConnection.findFirst({
        where: {
          organizationId: params.organizationId,
          id: params.connectionId,
        },
        select: { externalId: true },
      })
    )?.externalId;
  } else if (params.guardrailId) {
    stored = (
      await params.prisma.gatewayGuardrail.findFirst({
        where: {
          organizationId: params.organizationId,
          id: params.guardrailId,
        },
        select: { externalId: true },
      })
    )?.externalId;
  }
  if (stored) return { externalId: decrypt(stored) };
  return {
    externalId: deriveBedrockExternalId({
      owner: { type: "organization", organizationId: params.organizationId },
      nonce: params.nonce,
    }),
  };
}

/** Validates Bedrock IAM role access and returns the encrypted external ID to use/store. */
export function resolveGatewayBedrockExternalId(params: {
  organizationId: string;
  credential: string;
  region: string | null;
  session?: OrgAuthedContext["session"];
  externalIdNonce?: string;
  storedExternalId?: string | null;
  skipEntitlementCheck?: boolean;
}): string | undefined {
  const iamRole = parseBedrockIamRole(params.credential);
  if (!iamRole) return undefined;

  if (!params.skipEntitlementCheck) {
    const entitled = params.session
      ? hasEntitlement({
          sessionUser: params.session.user,
          entitlement: "bedrock-iam-role-auth",
          orgId: params.organizationId,
        })
      : false;
    if (!entitled) {
      throw new InvalidRequestError(
        "IAM role auth for Bedrock is only available on the Enterprise plan.",
      );
    }
  }
  if (!getCrossAccountRoleArn()) {
    throw new InvalidRequestError(
      "IAM role auth for Bedrock is not available on this deployment.",
    );
  }
  if (params.region) {
    assertBedrockRolePartition(iamRole.roleArn, params.region);
  }

  if (params.storedExternalId) return params.storedExternalId;
  if (!params.externalIdNonce) {
    throw new InvalidRequestError(
      "The external ID for IAM role auth is missing. Reopen the form and try again.",
    );
  }
  return encrypt(
    deriveBedrockExternalId({
      owner: { type: "organization", organizationId: params.organizationId },
      nonce: params.externalIdNonce,
    }),
  );
}

export function assumeGatewayBedrockRoleCredentials(params: {
  organizationId: string;
  roleArn: string;
  externalId: string;
  scope: GatewayBedrockRoleScope;
}) {
  return createGatewayBedrockRoleCredentialProvider(params)();
}

function toGatewayResolveSigV4Auth(params: {
  credentials: {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
  };
  region: string;
}) {
  return {
    type: "aws-sigv4" as const,
    access_key_id: params.credentials.accessKeyId,
    secret_access_key: params.credentials.secretAccessKey,
    ...(params.credentials.sessionToken
      ? { session_token: params.credentials.sessionToken }
      : {}),
    region: params.region,
    service: "bedrock" as const,
  };
}

/** Exchanges a Bedrock IAM role connection for SigV4 wire auth, or returns `null` for API key connections. */
export async function resolveGatewayBedrockConnectionAuth(params: {
  organizationId: string;
  config: unknown;
  credential: string;
  externalId: string | null;
}) {
  const iamRole = parseBedrockIamRole(params.credential);
  if (!iamRole) return null;
  if (!params.externalId) {
    throw new Error("Bedrock IAM role connection has no external ID");
  }
  const { region } = GatewayBedrockConfigSchema.parse(params.config);
  const credentials = await assumeGatewayBedrockRoleCredentials({
    organizationId: params.organizationId,
    roleArn: iamRole.roleArn,
    externalId: params.externalId,
    scope: "invoke",
  });
  return toGatewayResolveSigV4Auth({ credentials, region });
}

/** Resolves a cached Bedrock guardrail credential into SigV4 `auth` or bearer `api_key`. */
export async function resolveGatewayBedrockGuardrailAuth(params: {
  organizationId: string;
  region: string;
  decryptedCredential: string;
  encryptedExternalId?: string | null;
}) {
  const iamRole = parseBedrockIamRole(params.decryptedCredential);
  if (iamRole) {
    if (!params.encryptedExternalId) {
      throw new Error("Bedrock IAM role guardrail has no external ID");
    }
    const credentials = await assumeGatewayBedrockRoleCredentials({
      organizationId: params.organizationId,
      roleArn: iamRole.roleArn,
      externalId: params.encryptedExternalId,
      scope: "guardrail",
    });
    return {
      auth: toGatewayResolveSigV4Auth({ credentials, region: params.region }),
    };
  }
  return { api_key: decodeBedrockApiKey(params.decryptedCredential) };
}

export async function signGatewayBedrockRoleRequest(params: {
  method: "GET" | "POST";
  url: URL;
  region: string;
  headers?: Record<string, string>;
  body?: string;
  organizationId: string;
  roleArn: string;
  externalId: string;
  scope: GatewayBedrockRoleScope;
}): Promise<Record<string, string>> {
  const credentials = await assumeGatewayBedrockRoleCredentials({
    organizationId: params.organizationId,
    roleArn: params.roleArn,
    externalId: params.externalId,
    scope: params.scope,
  });
  return signGatewayBedrockRequest({
    method: params.method,
    url: params.url,
    region: params.region,
    headers: params.headers,
    body: params.body,
    credentials,
  });
}

/** True when STS explicitly rejected the customer's role, trust policy, or external ID. */
export function isBedrockRoleDenialError(error: unknown): boolean {
  return error instanceof InvalidRequestError || isAccessDeniedError(error);
}

/** Maps a Bedrock IAM role assumption error to a user-safe rejection or 503. */
export function rethrowBedrockRoleValidationError(
  error: unknown,
  fallbackMessage = "AWS denied assuming the IAM role. Check the role ARN and trust policy.",
): never {
  if (error instanceof ProviderCredentialRejectedError) throw error;
  if (error instanceof InvalidRequestError) {
    throw new ProviderCredentialRejectedError(
      { status: null, body: error.message },
      error.message,
    );
  }
  if (isAccessDeniedError(error)) {
    throw new ProviderCredentialRejectedError(
      { status: null, body: fallbackMessage },
      fallbackMessage,
    );
  }
  throw new ServiceUnavailableError(
    "IAM role authentication is temporarily unavailable, try again later",
  );
}
