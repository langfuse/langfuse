import { z } from "zod";
import {
  STORAGE_ROLE_ARN_INVALID_MESSAGE,
  STORAGE_ROLE_ARN_REGEX,
} from "../domain/storage-role-auth";

// Sentinel value for Bedrock default credential provider chain
export const BEDROCK_USE_DEFAULT_CREDENTIALS =
  "__BEDROCK_DEFAULT_CREDENTIALS__";

// Sentinel value for Vertex AI default credential provider chain (ADC)
export const VERTEXAI_USE_DEFAULT_CREDENTIALS =
  "__VERTEXAI_DEFAULT_CREDENTIALS__";

// Sentinel value for Azure default / managed identity credentials via Microsoft Entra ID
export const AZURE_USE_DEFAULT_CREDENTIALS = "__AZURE_DEFAULT_CREDENTIALS__";

// Sentinel the blob-storage form sends as the GCS secret to request the
// deployment's default credentials (ADC) instead of a service account key.
// Never persisted: a keyless GCS integration stores secretAccessKey = null.
export const GCS_USE_DEFAULT_CREDENTIALS = "__GCS_DEFAULT_CREDENTIALS__";

export const BedrockConfigSchema = z.object({
  region: z.string(),
  // Settings per custom model, keyed by the custom model name. `modelFamily`
  // marks models whose id does not reveal an Anthropic model, such as
  // application inference profile ARNs, so the AI SDK uses Anthropic request
  // features for them.
  customModelConfig: z
    .record(z.string(), z.object({ modelFamily: z.literal("anthropic") }))
    .optional(),
});
export type BedrockConfig = z.infer<typeof BedrockConfigSchema>;

export const LLMConnectionConfigValueSchema = z.union([
  z.string(),
  z.boolean(),
  z.record(z.string(), z.record(z.string(), z.string())),
]);
export const LLMConnectionConfigSchema = z.record(
  z.string(),
  LLMConnectionConfigValueSchema,
);
export type LLMConnectionConfig = z.infer<typeof LLMConnectionConfigSchema>;

export const OpenAIConfigSchema = z
  .object({
    useResponsesApi: z.boolean().default(false),
  })
  .strict();
export type OpenAIConfig = z.infer<typeof OpenAIConfigSchema>;

export const BedrockAccessKeysSchema = z
  .object({
    accessKeyId: z.string().min(1),
    secretAccessKey: z.string().min(1),
  })
  .strict();
export type BedrockAccessKeys = z.infer<typeof BedrockAccessKeysSchema>;

export const BedrockApiKeySchema = z
  .object({
    apiKey: z.string().min(1),
  })
  .strict();
export type BedrockApiKey = z.infer<typeof BedrockApiKeySchema>;

export const BedrockCredentialSchema = z.union([
  BedrockAccessKeysSchema,
  BedrockApiKeySchema,
]);
export type BedrockCredential = z.infer<typeof BedrockCredentialSchema>;

// Not part of BedrockCredentialSchema: only connections created by an entitled
// organization may store a role, so every other path keeps rejecting it.
export const BedrockIamRoleSchema = z
  .object({
    roleArn: z
      .string()
      .regex(STORAGE_ROLE_ARN_REGEX, STORAGE_ROLE_ARN_INVALID_MESSAGE),
  })
  .strict();
export type BedrockIamRole = z.infer<typeof BedrockIamRoleSchema>;

export function parseBedrockIamRole(secretKey: string): BedrockIamRole | null {
  try {
    const parsed = BedrockIamRoleSchema.safeParse(JSON.parse(secretKey));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const BEDROCK_ROLE_ACTIONS = [
  "bedrock:InvokeModel",
  "bedrock:InvokeModelWithResponseStream",
] as const;

export const GATEWAY_BEDROCK_MODEL_LIST_ACTIONS = [
  "bedrock:ListFoundationModels",
  "bedrock:ListInferenceProfiles",
] as const;

export const GATEWAY_BEDROCK_GUARDRAIL_ROLE_ACTIONS = [
  "bedrock:ApplyGuardrail",
] as const;

// Also the session policy of every assumed-role session, so the role is
// limited to model invocation even if the customer grants it more.
export const BEDROCK_ROLE_PERMISSION_POLICY = {
  Version: "2012-10-17",
  Statement: [
    {
      Effect: "Allow",
      Action: [...BEDROCK_ROLE_ACTIONS],
      Resource: "*",
    },
  ],
};

// Permission policy shown for AI Gateway Bedrock connections: model invocation
// plus optional model discovery actions.
export const GATEWAY_BEDROCK_ROLE_PERMISSION_POLICY = {
  Version: "2012-10-17",
  Statement: [
    {
      Effect: "Allow",
      Action: [...BEDROCK_ROLE_ACTIONS, ...GATEWAY_BEDROCK_MODEL_LIST_ACTIONS],
      Resource: "*",
    },
  ],
};

// Session policy used by Web when discovering Bedrock models for a gateway connection.
export const GATEWAY_BEDROCK_MODEL_LIST_SESSION_POLICY = {
  Version: "2012-10-17",
  Statement: [
    {
      Effect: "Allow",
      Action: [...GATEWAY_BEDROCK_MODEL_LIST_ACTIONS],
      Resource: "*",
    },
  ],
};

// Permission and session policy for AI Gateway Bedrock guardrails.
export const GATEWAY_BEDROCK_GUARDRAIL_ROLE_PERMISSION_POLICY = {
  Version: "2012-10-17",
  Statement: [
    {
      Effect: "Allow",
      Action: [...GATEWAY_BEDROCK_GUARDRAIL_ROLE_ACTIONS],
      Resource: "*",
    },
  ],
};

export const VertexAIConfigSchema = z
  .object({
    location: z.string().optional(),
    // Optional GCP project override used only when Application Default Credentials
    // (ADC) are in effect and the server has opted in via
    // VERTEXAI_ADC_ALLOW_PROJECT_OVERRIDE. Ignored otherwise.
    projectId: z.string().optional(),
  })
  .strict();

export type VertexAIConfig = z.infer<typeof VertexAIConfigSchema>;

export const GCPServiceAccountKeySchema = z.object({
  type: z.literal("service_account"),
  project_id: z.string(),
  private_key_id: z.string(),
  private_key: z.string(),
  client_email: z.string(),
  client_id: z.string(),
  auth_uri: z.string(),
  token_uri: z.string(),
  auth_provider_x509_cert_url: z.string(),
  client_x509_cert_url: z.string(),
});

export type GCPServiceAccountKey = z.infer<typeof GCPServiceAccountKeySchema>;

// The tenant flows into the Entra authority URL path
// (https://login.microsoftonline.com/{tenantId}), so it is limited to a
// tenant GUID or a verified domain name.
export const AZURE_TENANT_ID_PATTERN =
  /^[0-9A-Za-z](?:[0-9A-Za-z.-]{0,253}[0-9A-Za-z])?$/;

export const AzureEntraServicePrincipalSchema = z
  .object({
    tenantId: z
      .string()
      .regex(
        AZURE_TENANT_ID_PATTERN,
        "Tenant ID must be a directory (tenant) ID or a verified domain name",
      ),
    clientId: z.string().trim().min(1),
    clientSecret: z.string().min(1),
  })
  .strict();
export type AzureEntraServicePrincipal = z.infer<
  typeof AzureEntraServicePrincipalSchema
>;

export const AzureManagedIdentitySchema = z
  .object({
    managedIdentityClientId: z.string().trim().min(1),
  })
  .strict();
export type AzureManagedIdentity = z.infer<typeof AzureManagedIdentitySchema>;

export type AzureCredential =
  | { type: "api-key"; apiKey: string }
  | ({ type: "service-principal" } & AzureEntraServicePrincipal)
  | { type: "default-credentials"; managedIdentityClientId?: string };

export const INVALID_AZURE_ENTRA_CREDENTIALS_MESSAGE =
  "Invalid Azure Entra ID credentials. Expected a JSON object with {tenantId, clientId, clientSecret}.";

/**
 * Resolves the persisted Azure secret contract: the default-credentials
 * sentinel, a service principal or user-assigned managed identity JSON object,
 * or a plain API key. Azure API keys never start with `{`, so a JSON-looking
 * secret must match one of the Entra credential schemas.
 */
export function parseAzureCredential(secretKey: string): AzureCredential {
  if (secretKey === AZURE_USE_DEFAULT_CREDENTIALS) {
    return { type: "default-credentials" };
  }

  if (!secretKey.trimStart().startsWith("{")) {
    return { type: "api-key", apiKey: secretKey };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(secretKey);
  } catch {
    throw new Error(INVALID_AZURE_ENTRA_CREDENTIALS_MESSAGE);
  }

  if (
    parsedJson &&
    typeof parsedJson === "object" &&
    "managedIdentityClientId" in parsedJson
  ) {
    const managedIdentity = AzureManagedIdentitySchema.safeParse(parsedJson);
    if (!managedIdentity.success) {
      throw new Error(
        `Invalid Azure managed identity configuration. ${managedIdentity.error.issues.map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message)).join("; ")}`,
      );
    }
    return {
      type: "default-credentials",
      managedIdentityClientId: managedIdentity.data.managedIdentityClientId,
    };
  }

  const result = AzureEntraServicePrincipalSchema.safeParse(parsedJson);
  if (!result.success) {
    throw new Error(
      `${INVALID_AZURE_ENTRA_CREDENTIALS_MESSAGE} ${result.error.issues.map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message)).join("; ")}`,
    );
  }

  return { type: "service-principal", ...result.data };
}
