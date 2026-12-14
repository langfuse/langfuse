export function formatGatewayMcpAuthHeaderValue(params: {
  prefix: string | null | undefined;
  secretValue: string;
}) {
  const trimmedPrefix = params.prefix?.trim() ?? "";
  const trimmedValue = params.secretValue.trim();
  return trimmedPrefix ? `${trimmedPrefix} ${trimmedValue}` : trimmedValue;
}
