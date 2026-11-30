import { InvalidRequestError } from "@langfuse/shared";

import { ProviderCredentialRejectedError } from "@/src/features/ai-gateway/server/provider/connection/ProviderCredentialRejectedError";
import { getGatewayFetch } from "@/src/features/ai-gateway/server/provider/getGatewayFetch";

const TEST_TIMEOUT_MS = 10_000;
const TEST_FAILED_MESSAGE = "Guardrail test failed";

/**
 * Sends one test request to an external guardrail provider with either a bearer
 * API key or pre-signed headers (e.g. AWS SigV4). Throws
 * `ProviderCredentialRejectedError` when the provider is unreachable, rejects
 * the request, or answers in an unexpected shape.
 */
export async function postExternalGuardrailTest(
  params: {
    url: string;
    body: unknown;
    serializedBody?: string;
    providerName: string;
    unreachableMessage: string;
    isExpectedResponse: (json: unknown) => boolean;
  } & (
    | { apiKey: string; headers?: undefined }
    | { apiKey?: undefined; headers: Record<string, string> }
  ),
) {
  const fetcher = getGatewayFetch({
    baseURL: null,
    extraHeaders: {},
    logContext: `AI Gateway ${params.providerName} guardrail validation`,
  });

  const headers = params.headers ?? {
    authorization: `Bearer ${params.apiKey}`,
    "content-type": "application/json",
    accept: "application/json",
  };
  const bodyString = params.serializedBody ?? JSON.stringify(params.body);

  let response: Response;
  try {
    response = await fetcher(params.url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
      headers,
      body: bodyString,
    });
  } catch (error) {
    if (error instanceof InvalidRequestError) throw error;
    throw new ProviderCredentialRejectedError(
      { status: null, body: params.unreachableMessage },
      TEST_FAILED_MESSAGE,
    );
  }

  const body = await response.text().catch(() => "");
  if (!response.ok) {
    throw new ProviderCredentialRejectedError(
      {
        status: response.status,
        body:
          body ||
          response.statusText ||
          `${params.providerName} rejected the request.`,
      },
      TEST_FAILED_MESSAGE,
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    json = null;
  }
  if (!params.isExpectedResponse(json)) {
    throw new ProviderCredentialRejectedError(
      {
        status: response.status,
        body: `Unexpected response from ${params.providerName}.`,
      },
      TEST_FAILED_MESSAGE,
    );
  }
}
