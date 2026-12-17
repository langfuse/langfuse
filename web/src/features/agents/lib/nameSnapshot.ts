const STORAGE_KEY = "langfuse:agent-names:v1";
const MAX_SCOPES = 6;
const MAX_NAMES = 50;
const MAX_AGE_MS = 15 * 60 * 1000;
/** A snapshot without names holds only that a lookup found none. */
const MAX_EMPTY_AGE_MS = 7 * 24 * 60 * 60 * 1000;

type Snapshot = { scope: string; names: string[]; fetchedAt: number };
type StorageAccess = Pick<Storage, "getItem" | "setItem" | "removeItem">;
let generation = 0;

export function agentNameSnapshotScope(
  userId: string,
  projectId: string,
  rangeToken: string,
) {
  return JSON.stringify([userId, projectId, rangeToken]);
}

/** Access loss invalidates writers held by already-running discovery requests. */
export function createNameSnapshotWriter(
  storage: StorageAccess,
  scope: string,
) {
  const startedGeneration = generation;
  return (names: string[], now: number) => {
    if (startedGeneration === generation)
      writeNameSnapshot(storage, scope, names, now);
  };
}

function snapshots(storage: StorageAccess, now: number): Snapshot[] {
  try {
    const data: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (value): value is Snapshot =>
          value &&
          typeof value.scope === "string" &&
          typeof value.fetchedAt === "number" &&
          value.fetchedAt <= now &&
          Array.isArray(value.names) &&
          now - value.fetchedAt <
            (value.names.length === 0 ? MAX_EMPTY_AGE_MS : MAX_AGE_MS) &&
          value.names.length <= MAX_NAMES &&
          value.names.every(
            (name: unknown) =>
              typeof name === "string" &&
              name.length > 0 &&
              name.length <= 2048,
          ),
      )
      .slice(0, MAX_SCOPES);
  } catch {
    // Storage can be blocked or full; discovery remains available without it.
    return [];
  }
}

export function readNameSnapshot(
  storage: StorageAccess,
  scope: string,
  now: number,
): string[] {
  return (
    snapshots(storage, now).find((snapshot) => snapshot.scope === scope)
      ?.names ?? []
  );
}

/** True when the scope's last complete lookup found no names. */
export function isNameSnapshotEmpty(
  storage: StorageAccess,
  scope: string,
  now: number,
): boolean {
  return (
    snapshots(storage, now).find((snapshot) => snapshot.scope === scope)?.names
      .length === 0
  );
}

function writeNameSnapshot(
  storage: StorageAccess,
  scope: string,
  names: string[],
  now: number,
) {
  try {
    const remaining = snapshots(storage, now).filter(
      (snapshot) => snapshot.scope !== scope,
    );
    const boundedNames = [...new Set(names)]
      .filter((name) => name.length > 0 && name.length <= 2048)
      .slice(0, MAX_NAMES);
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        [{ scope, names: boundedNames, fetchedAt: now }, ...remaining].slice(
          0,
          MAX_SCOPES,
        ),
      ),
    );
  } catch {
    // A name snapshot is optional and contains no query results or payloads.
  }
}

export function clearAgentNameSnapshots() {
  generation += 1;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* Browser storage is optional. */
  }
}
