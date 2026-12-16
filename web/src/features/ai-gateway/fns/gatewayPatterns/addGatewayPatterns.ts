import { toTypedGatewayPattern } from "./toTypedGatewayPattern";

/** Adds comma-separated typed patterns to an existing pattern list, skipping blanks and duplicates. */
export function addGatewayPatterns(
  patterns: readonly string[],
  draft: string,
): string[] {
  return [
    ...new Set([
      ...patterns,
      ...draft.split(",").flatMap((text) => {
        const pattern = toTypedGatewayPattern(text);
        return pattern === null ? [] : [pattern];
      }),
    ]),
  ];
}
