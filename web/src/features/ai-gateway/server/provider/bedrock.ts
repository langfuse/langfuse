import {
  BedrockApiKeySchema,
  BedrockIamRoleSchema,
  InvalidRequestError,
  parseBedrockIamRole,
  ServiceUnavailableError,
} from "@langfuse/shared";
import {
  createGatewayBedrockRoleCredentialProvider,
  type GatewayBedrockRoleScope,
  signGatewayBedrockRequest,
} from "@langfuse/shared/src/server/ee/bedrockRoleAuth/bedrockRoleCredentials";
import { CrossAccountRoleError } from "@langfuse/shared/src/server/ee/customerRoleAuth/customerRoleCredentials";
import { z } from "zod/v4";

import { ProviderCredentialRejectedError } from "@/src/features/ai-gateway/server/provider/connection/ProviderCredentialRejectedError";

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

// Same shape as LLM connections so IAM role and SigV4 credentials share the column.
export function encodeBedrockCredential(apiKey: string) {
  return JSON.stringify(BedrockApiKeySchema.parse({ apiKey }));
}

export function encodeBedrockIamRoleCredential(roleArn: string) {
  return JSON.stringify(BedrockIamRoleSchema.parse({ roleArn }));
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

export function bedrockRuntimeOrigin(config: GatewayBedrockConfig) {
  return `https://bedrock-runtime.${config.region}.amazonaws.com`;
}

export function bedrockControlPlaneOrigin(config: GatewayBedrockConfig) {
  return `https://bedrock.${config.region}.amazonaws.com`;
}

export function assumeGatewayBedrockRoleCredentials(params: {
  organizationId: string;
  roleArn: string;
  externalId: string;
  scope: GatewayBedrockRoleScope;
}) {
  return createGatewayBedrockRoleCredentialProvider(params)();
}

export function toGatewayResolveSigV4Auth(params: {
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

/** Maps a Bedrock IAM role assumption error to a user-safe rejection or 503. */
export function rethrowBedrockRoleValidationError(
  error: unknown,
  fallbackMessage = "AWS denied assuming the IAM role. Check the role ARN and trust policy.",
): never {
  if (error instanceof ProviderCredentialRejectedError) throw error;
  if (error instanceof CrossAccountRoleError) {
    throw new ServiceUnavailableError(
      "IAM role authentication is temporarily unavailable, try again later",
    );
  }
  if (error instanceof InvalidRequestError) {
    throw new ProviderCredentialRejectedError(
      { status: null, body: error.message },
      error.message,
    );
  }
  throw new ProviderCredentialRejectedError(
    { status: null, body: fallbackMessage },
    fallbackMessage,
  );
}
