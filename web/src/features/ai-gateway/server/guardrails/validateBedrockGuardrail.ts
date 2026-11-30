import { InvalidRequestError, parseBedrockIamRole } from "@langfuse/shared";

import { postExternalGuardrailTest } from "@/src/features/ai-gateway/server/guardrails/postExternalGuardrailTest";
import {
  bedrockRuntimeOrigin,
  rethrowBedrockRoleValidationError,
  signGatewayBedrockRoleRequest,
} from "@/src/features/ai-gateway/server/provider/bedrock";
import type { GatewayBedrockGuardrailConfig } from "@/src/features/ai-gateway/types/gatewayGuardrail";

/** Checks the key or IAM role and guardrail against Bedrock `ApplyGuardrail` with one harmless input; throws `ProviderCredentialRejectedError` on rejection. */
export async function validateBedrockGuardrail(
  params: GatewayBedrockGuardrailConfig & {
    apiKey: string;
    organizationId?: string;
    externalId?: string | null;
  },
) {
  const origin = bedrockRuntimeOrigin({ region: params.region });
  const url = `${origin}/guardrail/${encodeURIComponent(params.guardrailId)}/version/${encodeURIComponent(params.guardrailVersion)}/apply`;
  const body = { source: "INPUT", content: [{ text: { text: "Hello" } }] };
  const isExpectedResponse = (json: unknown) => {
    const action = (json as { action?: unknown } | null)?.action;
    return action === "NONE" || action === "GUARDRAIL_INTERVENED";
  };

  const iamRole = parseBedrockIamRole(params.apiKey);
  if (!iamRole) {
    await postExternalGuardrailTest({
      url,
      apiKey: params.apiKey,
      body,
      providerName: "Amazon Bedrock",
      unreachableMessage:
        "Could not reach Amazon Bedrock in the selected region.",
      isExpectedResponse,
    });
    return;
  }

  if (!params.organizationId || !params.externalId) {
    throw new InvalidRequestError(
      "The external ID for IAM role auth is missing. Reopen the form and try again.",
    );
  }
  const serializedBody = JSON.stringify(body);
  let signedHeaders: Record<string, string>;
  try {
    signedHeaders = await signGatewayBedrockRoleRequest({
      method: "POST",
      url: new URL(url),
      region: params.region,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: serializedBody,
      organizationId: params.organizationId,
      roleArn: iamRole.roleArn,
      externalId: params.externalId,
      scope: "guardrail",
    });
  } catch (error) {
    rethrowBedrockRoleValidationError(error);
  }
  await postExternalGuardrailTest({
    url,
    headers: signedHeaders,
    body,
    serializedBody,
    providerName: "Amazon Bedrock",
    unreachableMessage:
      "Could not reach Amazon Bedrock in the selected region.",
    isExpectedResponse,
  });
}
