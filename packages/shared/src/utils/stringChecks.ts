export function getIsCharOrUnderscore(value: string): boolean {
  const charOrUnderscore = /^[\p{L}\p{N}_]+$/u;

  return charOrUnderscore.test(value);
}

// Regex for valid variable names (unicode letters, underscores, starting with letter)
export const VARIABLE_REGEX = /^\p{L}[\p{L}\p{N}_]*$/u;

// Regex to find variables in mustache syntax. Extra surrounding braces are
// treated as literals by SDK/compiler behavior, e.g. {{{name}}} -> {value}.
export const MUSTACHE_REGEX = /{{([^{}]*)}}/g;

// Regex to find multiline variables
export const MULTILINE_VARIABLE_REGEX = /{{[^{}\n]*\n[^{}]*}}/g;

// Regex to find unclosed variables
export const UNCLOSED_VARIABLE_REGEX = /{{(?!{)(?![^{]*}})/g;

// Smithy host-label check used by S3-compatible clients. AWS, GCS XML/S3,
// Cloudflare R2, MinIO, Azure location IDs (eastus), and OCI region ids all
// fit this pattern. Spaces, underscores, and GCP dual-region `+` syntax are
// rejected because they throw inside the AWS SDK and can terminate the process.
export const BLOB_STORAGE_REGION_REGEX = /^(?!.*-$)(?!-)[a-zA-Z0-9-]{1,63}$/;

export const BLOB_STORAGE_REGION_INVALID_MESSAGE =
  "Region must be 1-63 letters, numbers, or hyphens, and cannot start or end with a hyphen";

export function normalizeBlobStorageRegion(region: string): string {
  const normalizedRegion = region.trim();
  if (!BLOB_STORAGE_REGION_REGEX.test(normalizedRegion)) {
    throw new Error(BLOB_STORAGE_REGION_INVALID_MESSAGE);
  }
  return normalizedRegion;
}

export function isValidVariableName(variable: string): boolean {
  return VARIABLE_REGEX.test(variable);
}

export function extractVariables(mustacheString: string): string[] {
  const matches = Array.from(mustacheString.matchAll(MUSTACHE_REGEX))
    .map((match) => match[1])
    .filter(isValidVariableName);

  return [...new Set(matches)];
}

export function stringifyValue(value: unknown) {
  switch (typeof value) {
    case "string":
      return value;
    case "number":
      return value.toString();
    case "boolean":
      return value.toString();
    default:
      return JSON.stringify(value);
  }
}

const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

function splitGraphemes(str: string): string[] {
  return Array.from(graphemeSegmenter.segment(str), ({ segment }) => segment);
}

export function countGraphemes(str: string): number {
  return splitGraphemes(str).length;
}

/**
 * Truncates to at most `n` code points without splitting a grapheme cluster.
 * Appends "..." when characters were removed.
 */
export function truncate(str: string, n = 16) {
  // UTF-16 length is an upper bound on the code-point count.
  if (str.length <= n) {
    return str;
  }

  let kept = "";
  let codePoints = 0;

  for (const { segment } of graphemeSegmenter.segment(str)) {
    const segmentCodePoints = Array.from(segment).length;
    if (codePoints + segmentCodePoints > n) {
      return `${kept}...`;
    }
    kept += segment;
    codePoints += segmentCodePoints;
  }

  return str;
}

export function truncateWithSuffix(
  str: string,
  n: number,
  {
    suffix,
    limitIncludesSuffix,
  }: { suffix: string; limitIncludesSuffix: boolean },
) {
  const graphemes = splitGraphemes(str);
  if (graphemes.length > n) {
    if (!limitIncludesSuffix) return graphemes.slice(0, n).join("") + suffix;

    const limit = Math.max(0, Math.floor(n));
    const suffixGraphemes = splitGraphemes(suffix).slice(0, limit);
    return (
      graphemes.slice(0, limit - suffixGraphemes.length).join("") +
      suffixGraphemes.join("")
    );
  }
  return str;
}
