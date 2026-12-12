import { createAzure } from "@ai-sdk/azure";
import { AuthenticationError } from "@azure/identity";
import { APICallError, type EmbeddingModel, type LanguageModel } from "ai";

import {
  type AzureCredential,
  parseAzureCredential,
} from "../../../../interfaces/customLLMProviderConfigSchemas";
import { LLMValidationError } from "../../errors";
import {
  AZURE_COGNITIVE_SERVICES_TOKEN_SCOPE,
  AzureEntraTokenExchangeError,
  getAzureEntraAccessToken,
} from "./azureAuth";
import { trimTrailingSlashes } from "./utils";

// Pinned to the API version used by existing Langfuse Azure connections.
const AZURE_OPENAI_API_VERSION = "2025-02-01-preview";

export type AzureBaseURLTranslation =
  | { ok: true; value: string }
  | { ok: false; reason: string };

/**
 * Langfuse historically passed Azure base paths directly to LangChain as
 * `azureOpenAIBasePath`. Existing connections therefore contain several valid
 * shapes:
 *
 * - `https://{instance}.openai.azure.com/openai`
 * - `https://{instance}.openai.azure.com/openai/deployments`
 * - `https://{instance}.openai.azure.com/openai/deployments/{deployment}`
 * - a proxy-specific prefix that is not an Azure resource URL
 *
 * The AI SDK's deployment-based mode appends
 * `/deployments/{deployment}{path}` to its `baseURL`, so any persisted URL that
 * already contains `/deployments` is normalized back to its parent prefix.
 * Unknown custom prefixes are passed through for proxy compatibility.
 */
export function translateAzureBaseURL(
  baseURL: string | null | undefined,
): AzureBaseURLTranslation {
  if (!baseURL) {
    return { ok: false, reason: "Azure connections require a base URL" };
  }

  const trimmed = trimTrailingSlashes(baseURL);
  const [pathWithoutQuery] = trimmed.split(/[?#]/, 1);
  const pathSegments = pathWithoutQuery.split("/");
  const deploymentsIndex = pathSegments.findIndex(
    (segment) => segment === "deployments",
  );
  if (deploymentsIndex >= 0) {
    return {
      ok: true,
      value: trimTrailingSlashes(
        pathSegments.slice(0, deploymentsIndex).join("/"),
      ),
    };
  }

  return { ok: true, value: trimmed };
}

function parseAzureConnectionCredential(
  secretKey: string,
): Exclude<AzureCredential, { type: "default-credentials" }> {
  let credential: AzureCredential;
  try {
    credential = parseAzureCredential(secretKey);
  } catch (cause) {
    throw new LLMValidationError({
      code: "invalid-connection",
      message: cause instanceof Error ? cause.message : String(cause),
      cause,
    });
  }
  // A managed identity token belongs to the Langfuse deployment, while the
  // connection's base URL is user-controlled.
  if (credential.type === "default-credentials") {
    throw new LLMValidationError({
      code: "invalid-connection",
      message:
        "Managed identity authentication is not supported for Azure LLM connections. Use an API key or a service principal.",
    });
  }
  return credential;
}

/**
 * Surfaces a failed token exchange like a provider auth failure: credentials
 * Entra rejected as a non-retryable 401, everything else as retryable.
 * `@azure/identity` also wraps network failures and timeouts as credential
 * errors, so only an `AuthenticationError` counts as a rejection here.
 */
function toAzureEntraApiCallError(error: unknown, tenantId: string): unknown {
  if (!(error instanceof AzureEntraTokenExchangeError)) return error;
  const isRejectedCredential =
    error.isCredentialError && error.cause instanceof AuthenticationError;
  return new APICallError({
    message: `Microsoft Entra ID token exchange failed: ${error.message}`,
    url: `https://login.microsoftonline.com/${tenantId}`,
    requestBodyValues: undefined,
    statusCode: getTokenExchangeStatusCode(error, isRejectedCredential),
    isRetryable: !isRejectedCredential,
    cause: error,
  });
}

function getTokenExchangeStatusCode(
  error: AzureEntraTokenExchangeError,
  isRejectedCredential: boolean,
): number | undefined {
  if (isRejectedCredential) return 401;
  // A credential error without an Entra response carries a synthetic 401.
  if (error.isCredentialError) return undefined;
  return error.status ?? undefined;
}

function createAzureProvider(params: {
  apiKey: string;
  baseURL?: string | null;
  extraHeaders?: Record<string, string>;
  fetch: typeof fetch;
}) {
  const baseUrlTranslation = translateAzureBaseURL(params.baseURL);
  if (!baseUrlTranslation.ok) {
    // Configuration validation runs before model construction; keep this
    // defensive guard so the provider cannot be built from an invalid URL.
    throw new Error(baseUrlTranslation.reason);
  }

  const credential = parseAzureConnectionCredential(params.apiKey);

  return createAzure({
    ...(credential.type === "service-principal"
      ? {
          tokenProvider: () =>
            getAzureEntraAccessToken({
              credential,
              scope: AZURE_COGNITIVE_SERVICES_TOKEN_SCOPE,
            }).catch((error: unknown) => {
              throw toAzureEntraApiCallError(error, credential.tenantId);
            }),
        }
      : { apiKey: credential.apiKey }),
    baseURL: baseUrlTranslation.value,
    apiVersion: AZURE_OPENAI_API_VERSION,
    useDeploymentBasedUrls: true,
    headers: params.extraHeaders,
    fetch: params.fetch,
  });
}

export function buildAzureModel(params: {
  modelId: string;
  apiKey: string;
  baseURL?: string | null;
  extraHeaders?: Record<string, string>;
  fetch: typeof fetch;
}): LanguageModel {
  // Azure connections use Chat Completions; the model name is the deployment.
  return createAzureProvider(params).chat(params.modelId);
}

export function buildAzureEmbeddingModel(params: {
  modelId: string;
  apiKey: string;
  baseURL?: string | null;
  extraHeaders?: Record<string, string>;
  fetch: typeof fetch;
}): EmbeddingModel {
  return createAzureProvider(params).embedding(params.modelId);
}
