import { GATEWAY_KEY_PLACEHOLDER } from "@/src/features/ai-gateway/constants/agentSetupInstructions";

/** Substitutes the secret key into a downloadable config template, escaping JSON string content. */
export function resolveAgentSetupDownloadContent(
  content: string,
  mimeType: string,
  secretKey: string | undefined,
) {
  if (!secretKey || !content.includes(GATEWAY_KEY_PLACEHOLDER)) {
    return content;
  }
  const replacement = mimeType.startsWith("application/json")
    ? JSON.stringify(secretKey).slice(1, -1)
    : secretKey;
  return content.replaceAll(GATEWAY_KEY_PLACEHOLDER, replacement);
}
