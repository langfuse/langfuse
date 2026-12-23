import { afterEach, describe, expect, it, vi } from "vitest";
import {
  agentNameSnapshotScope,
  clearAgentNameSnapshots,
  createNameSnapshotWriter,
  isNameSnapshotEmpty,
  readNameSnapshot,
} from "./nameSnapshot";

const NOW = Date.UTC(2026, 11, 9, 10);
const STORAGE_KEY = "langfuse:agent-names:v1";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("agent name snapshots", () => {
  it("isolates accounts, projects and relative/custom period selections and expires old or future data", () => {
    const scope = agentNameSnapshotScope("user-a", "project-a", "last7Days");
    createNameSnapshotWriter(localStorage, scope)(["Researcher"], NOW);

    expect(readNameSnapshot(localStorage, scope, NOW + 14 * 60_000)).toEqual([
      "Researcher",
    ]);
    for (const otherScope of [
      agentNameSnapshotScope("user-b", "project-a", "last7Days"),
      agentNameSnapshotScope("user-a", "project-b", "last7Days"),
      agentNameSnapshotScope("user-a", "project-a", "last30Days"),
      agentNameSnapshotScope(
        "user-a",
        "project-a",
        "2026-12-01T00:00:00Z--2026-12-08T00:00:00Z",
      ),
    ])
      expect(readNameSnapshot(localStorage, otherScope, NOW)).toEqual([]);
    expect(readNameSnapshot(localStorage, scope, NOW + 15 * 60_000)).toEqual(
      [],
    );
    expect(readNameSnapshot(localStorage, scope, NOW - 1)).toEqual([]);
  });

  it("bounds and deduplicates names, replaces a scope in place and retains only recent scopes", () => {
    const names = Array.from({ length: 60 }, (_, index) => `Agent ${index}`);
    createNameSnapshotWriter(localStorage, "first")(
      ["", "x".repeat(2049), ...names, ...names],
      NOW,
    );
    expect(readNameSnapshot(localStorage, "first", NOW)).toEqual(
      names.slice(0, 50),
    );
    for (let index = 0; index < 6; index++)
      createNameSnapshotWriter(localStorage, `scope-${index}`)(
        [String(index)],
        NOW + index,
      );
    expect(readNameSnapshot(localStorage, "first", NOW + 6)).toEqual([]);
    createNameSnapshotWriter(localStorage, "scope-0")(["Refreshed"], NOW + 7);
    createNameSnapshotWriter(localStorage, "new")(["Newest"], NOW + 8);
    expect(readNameSnapshot(localStorage, "scope-0", NOW + 8)).toEqual([
      "Refreshed",
    ]);
    expect(readNameSnapshot(localStorage, "scope-1", NOW + 8)).toEqual([]);
  });

  it("recovers from corrupt/blocked storage and prevents late writers from restoring names after access cleanup", () => {
    for (const corrupt of [
      "{",
      "{}",
      '[{"scope":"scope","fetchedAt":1,"names":[false]}]',
    ]) {
      localStorage.setItem(STORAGE_KEY, corrupt);
      expect(readNameSnapshot(localStorage, "scope", NOW)).toEqual([]);
    }
    createNameSnapshotWriter(localStorage, "scope")(["Before sign-out"], NOW);
    const lateWrite = createNameSnapshotWriter(localStorage, "scope");
    localStorage.setItem("other-feature", "preserve me");
    clearAgentNameSnapshots();
    lateWrite(["Late response"], NOW + 1);
    expect(readNameSnapshot(localStorage, "scope", NOW + 1)).toEqual([]);
    expect(localStorage.getItem("other-feature")).toBe("preserve me");

    const blockedStorage = {
      getItem: () => {
        throw new Error("Blocked");
      },
      setItem: () => {
        throw new Error("Full");
      },
      removeItem: () => {
        throw new Error("Blocked");
      },
    };
    expect(readNameSnapshot(blockedStorage, "scope", NOW)).toEqual([]);
    expect(() =>
      createNameSnapshotWriter(blockedStorage, "scope")(["Name"], NOW),
    ).not.toThrow();
    vi.stubGlobal("localStorage", blockedStorage);
    expect(() => clearAgentNameSnapshots()).not.toThrow();
  });

  it("remembers a lookup that found no names for a week, and no other lookup", () => {
    createNameSnapshotWriter(localStorage, "empty")([], NOW, true);
    createNameSnapshotWriter(localStorage, "filtered")([], NOW);
    createNameSnapshotWriter(localStorage, "named")(["Researcher"], NOW);
    const day = 24 * 60 * 60_000;

    expect(isNameSnapshotEmpty(localStorage, "empty", NOW + 6 * day)).toBe(
      true,
    );
    expect(isNameSnapshotEmpty(localStorage, "empty", NOW + 7 * day)).toBe(
      false,
    );
    expect(isNameSnapshotEmpty(localStorage, "filtered", NOW)).toBe(false);
    expect(isNameSnapshotEmpty(localStorage, "named", NOW)).toBe(false);
    expect(isNameSnapshotEmpty(localStorage, "unseen", NOW)).toBe(false);
  });
});
