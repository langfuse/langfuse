const DISPLAY_CLIENT_ID_PATTERN =
  /^(?:Service principal|Managed identity) \((.+)\)$/;

export function parseAzureDisplayClientId(displaySecret: string): string {
  return DISPLAY_CLIENT_ID_PATTERN.exec(displaySecret)?.[1] ?? "";
}
