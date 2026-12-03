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

/**
 * Keys offered as columns: every observed key, plus the top-level segment of
 * each dotted key, so `agent` shows `agent.tools`, `agent.steps`, … together.
 */
export function getMetadataColumnKeys(observedKeys: string[]): string[] {
  const keys = new Set(observedKeys);
  for (const key of observedKeys) {
    const dot = key.indexOf(".");
    if (dot > 0) keys.add(key.slice(0, dot));
  }
  return [...keys].sort((a, b) => a.localeCompare(b));
}

function parseJsonContainer(value: unknown): unknown {
  if (typeof value !== "string" || !/^\s*[[{]/.test(value)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/**
 * Rebuilds the object under `key` from flattened `key.<path>` entries, the
 * shape ingestion stores nested metadata in.
 */
function collectNestedValue(
  metadata: Record<string, unknown>,
  key: string,
): Record<string, unknown> | undefined {
  const prefix = `${key}.`;
  let result: Record<string, unknown> | undefined;
  for (const [name, value] of Object.entries(metadata)) {
    if (!name.startsWith(prefix) || value === null || value === undefined) {
      continue;
    }
    const path = name.slice(prefix.length).split(".");
    if (path.includes("__proto__")) continue;
    if (result === undefined) result = {};
    let node: Record<string, unknown> | undefined = result;
    for (const segment of path.slice(0, -1)) {
      if (node[segment] === undefined) node[segment] = {};
      const child: unknown = node[segment];
      // A plain value already sits where this path needs an object.
      node =
        typeof child === "object" && child !== null && !Array.isArray(child)
          ? (child as Record<string, unknown>)
          : undefined;
      if (!node) break;
    }
    if (node) node[path[path.length - 1]] = parseJsonContainer(value);
  }
  return result;
}

/**
 * Reads one key from a row's metadata (a JSON string per
 * `MetadataDomainClient`) for that key's events-table column. A key that is
 * only a prefix of flattened keys shows the object they form. Missing, null
 * and empty values return undefined so the cell stays blank; objects and
 * arrays are shown as JSON.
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
  const value = Object.hasOwn(record, key)
    ? record[key]
    : collectNestedValue(record, key);
  if (value === null || value === undefined || value === "") return undefined;
  return typeof value === "string" ? value : JSON.stringify(value);
}
