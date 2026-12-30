import type {
  MetadataLeafType,
  StoredKeyInfo,
} from "./collectMetadataPathTypes";

/** One offered metadata key or value; `type` is the display-only hint. */
export type MetadataSuggestion = { value: string; type?: MetadataLeafType };

/**
 * Project the persisted per-project key map into option-map entries, keyed the
 * way both suggestion surfaces look them up: observed keys under `metadata`,
 * each key's observed values under `metadata.<key>`. Keys are sorted so
 * related dotted keys group together; `"mixed"`/null-only keys carry no type
 * hint. Empty when nothing has been observed, so callers can skip the merge.
 */
export function getObservedMetadataOptions(
  paths: Record<string, StoredKeyInfo> | undefined,
): Record<string, MetadataSuggestion[]> {
  const entries = Object.entries(paths ?? {});
  if (entries.length === 0) return {};
  const out: Record<string, MetadataSuggestion[]> = {
    metadata: [...entries]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, { type }]) =>
        type === "" || type === "mixed"
          ? { value: path }
          : { value: path, type },
      ),
  };
  for (const [path, { values }] of entries) {
    if (values !== undefined && values.length > 0) {
      out[`metadata.${path}`] = values.map((v) => ({ value: v }));
    }
  }
  return out;
}
