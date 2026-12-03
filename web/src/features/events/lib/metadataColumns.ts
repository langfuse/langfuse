import { type VisibilityState } from "@tanstack/react-table";
import { METADATA_COLUMN_ID_PREFIX } from "@langfuse/shared";

export function getMetadataColumnId(key: string): string {
  return `${METADATA_COLUMN_ID_PREFIX}${key}`;
}

/**
 * Column visibility as stored (localStorage and saved views): metadata columns
 * are listed only while shown.
 */
export function withoutHiddenMetadataColumns(
  visibility: VisibilityState,
): VisibilityState {
  return Object.fromEntries(
    Object.entries(visibility).filter(
      ([id, shown]) => shown || !id.startsWith(METADATA_COLUMN_ID_PREFIX),
    ),
  );
}

/** Table visibility: metadata columns not listed as shown are hidden. */
export function withHiddenMetadataColumns(
  visibility: VisibilityState,
  metadataColumnIds: string[],
): VisibilityState {
  return {
    ...Object.fromEntries(metadataColumnIds.map((id) => [id, false])),
    ...visibility,
  };
}

/** Keys of the metadata columns a visibility state shows. */
export function getShownMetadataKeys(visibility: VisibilityState): string[] {
  return Object.entries(visibility)
    .filter(([id, shown]) => shown && id.startsWith(METADATA_COLUMN_ID_PREFIX))
    .map(([id]) => id.slice(METADATA_COLUMN_ID_PREFIX.length));
}

/** Keys offered as columns, once each, sorted. */
export function getMetadataColumnKeys(keys: string[]): string[] {
  return [...new Set(keys)].sort((a, b) => a.localeCompare(b));
}

/**
 * Reads one key from a row's metadata (a JSON string per
 * `MetadataDomainClient`) for that key's events-table column. Missing, null
 * and empty values return undefined so the cell stays blank; non-string
 * values are shown as JSON.
 */
export function getMetadataColumnValue(
  metadata: unknown,
  key: string,
): string | undefined {
  let parsed: unknown = metadata;
  if (typeof metadata === "string") {
    try {
      parsed = JSON.parse(metadata);
    } catch {
      return undefined;
    }
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return undefined;
  }
  const record = parsed as Record<string, unknown>;
  const value = Object.hasOwn(record, key) ? record[key] : undefined;
  if (value === null || value === undefined || value === "") return undefined;
  return typeof value === "string" ? value : JSON.stringify(value);
}
