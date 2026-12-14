const MIN_LENGTH_FOR_SUFFIX = 9;
const SUFFIX_LENGTH = 4;

export function formatGatewayMcpCredentialHint(rawSecret: string) {
  const trimmed = rawSecret.trim();
  if (trimmed.length < MIN_LENGTH_FOR_SUFFIX) {
    return "····";
  }
  return `··${trimmed.slice(-SUFFIX_LENGTH)}`;
}
