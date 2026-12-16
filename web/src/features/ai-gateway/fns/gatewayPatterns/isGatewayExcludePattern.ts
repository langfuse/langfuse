const EXCLUDE_PREFIX = "-";

/** Whether a gateway pattern excludes matching entries instead of including them. */
export function isGatewayExcludePattern(pattern: string): boolean {
  return pattern.startsWith(EXCLUDE_PREFIX);
}
