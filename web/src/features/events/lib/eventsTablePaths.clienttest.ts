import { withAgentFilter } from "@/src/features/agents/lib/agentLinks";
// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  type FilterState,
  decodeFiltersGeneric,
  encodeFiltersGeneric,
} from "@langfuse/shared";
import {
  buildEventsTablePathForMetadataFilter,
  buildEventsTablePathForSpanName,
  buildEventsTablePathForObservationType,
  buildEventsTablePathForColumnFilter,
  buildEventsTableTracePath,
} from "./eventsTablePaths";

const PROJECT = "p1";

it.each([
  { name: "Researcher + Planner/研", requireRun: true },
  { requireRun: true },
])(
  "keeps a newly arrived observation inside a scoped trace link: %j",
  (scope) => {
    const from = new Date("2026-12-10T09:00:00Z");
    const anchor = new Date("2026-12-10T10:00:00Z");
    const timestamp = new Date("2026-12-10T10:02:00Z");
    const url = new URL(
      buildEventsTableTracePath({
        projectId: PROJECT,
        traceId: "live-trace",
        observationId: "live-observation",
        timestamp,
        agentScope: scope,
        dateRange: { from, to: anchor },
      }),
      "https://langfuse.local",
    );
    const [start, end] = url.searchParams
      .get("dateRange")!
      .split("-")
      .map(Number);
    expect(start).toBe(from.getTime());
    expect(end).toBeGreaterThan(timestamp.getTime());
    expect(url.pathname).toBe("/project/p1/traces/live-trace");
    expect(url.searchParams.get("observation")).toBe("live-observation");
    expect(url.searchParams.get("timestamp")).toBe(timestamp.toISOString());
    expect(url.searchParams.get("agent")).toBe(scope.name ?? null);
    expect(url.searchParams.get("isAgentRun")).toBe("true");
  },
);

it.each([
  { name: "Researcher + Planner/研" },
  { requireRun: true },
  { name: "Researcher", requireRun: true },
])("keeps scope through native table and widget drilldowns: %j", (scope) => {
  const query = new URLSearchParams({ dateRange: "7d" });
  if (scope.name) query.set("agent", scope.name);
  if (scope.requireRun) query.set("isAgentRun", "true");
  const currentPath = `/project/p1/traces?${query}`;
  const paths = [
    buildEventsTablePathForSpanName({
      currentPath,
      projectId: PROJECT,
      spanName: "model",
    }),
    buildEventsTablePathForObservationType({
      currentPath,
      projectId: PROJECT,
      observationType: "GENERATION",
    }),
    buildEventsTablePathForColumnFilter({
      currentPath,
      projectId: PROJECT,
      target: "traces",
      filter: {
        column: "userId",
        type: "string",
        operator: "=",
        value: "user",
      },
    }),
    buildEventsTablePathForMetadataFilter({
      currentPath,
      projectId: PROJECT,
      target: "observations",
      metadataKey: "scope",
      operator: "contains",
      value: "alpha",
    }),
  ];
  const widget = withAgentFilter(
    "/project/p1/traces?dateRange=7d&search=slow&filter=level%3BstringOptions%3B%3Bany+of%3BERROR",
    scope,
  );
  expect(new URL(widget, "https://x.local").searchParams.get("search")).toBe(
    "slow",
  );
  expect(new URL(widget, "https://x.local").searchParams.get("filter")).toBe(
    "level;stringOptions;;any of;ERROR",
  );
  paths.push(widget);
  for (const path of paths) {
    const url = new URL(path, "https://x.local");
    expect(url.searchParams.get("agent")).toBe(scope.name ?? null);
    expect(url.searchParams.get("isAgentRun")).toBe(
      scope.requireRun ? "true" : null,
    );
    expect(url.searchParams.get("dateRange")).toBe("7d");
  }
});

const meta = (
  key: string,
  operator: "=" | "contains" | "does not contain" | "starts with" | "ends with",
  value: string,
): FilterState[number] =>
  ({
    column: "metadata",
    type: "stringObject",
    key,
    operator,
    value,
  }) as FilterState[number];

/** Build a `currentPath` the same way the events table encodes its URL. */
const currentPathWith = (
  filters: FilterState,
  opts: { dateRange?: string } = {},
): string => {
  const params = new URLSearchParams();
  if (filters.length > 0) params.set("filter", encodeFiltersGeneric(filters));
  if (opts.dateRange) params.set("dateRange", opts.dateRange);
  const q = params.toString();
  return `/project/${PROJECT}/observations${q ? `?${q}` : ""}`;
};

/** Decode the filters the builder produced back out of the result path. */
const filtersOf = (path: string): FilterState => {
  const url = new URL(path, "https://x.local");
  return decodeFiltersGeneric(url.searchParams.get("filter") ?? "");
};

const build = (
  currentPath: string,
  operator: "contains" | "does not contain",
  opts: {
    metadataKey?: string;
    value?: string;
    target?: "observations" | "traces";
  } = {},
) =>
  buildEventsTablePathForMetadataFilter({
    currentPath,
    projectId: PROJECT,
    metadataKey: opts.metadataKey ?? "scope",
    value: opts.value ?? "alpha",
    operator,
    target: opts.target ?? "observations",
  });

describe("buildEventsTablePathForMetadataFilter", () => {
  it("adds a single clause from an empty filter state", () => {
    const path = build("/project/p1/observations", "contains");
    expect(path.startsWith("/project/p1/observations?")).toBe(true);
    expect(filtersOf(path)).toEqual([meta("scope", "contains", "alpha")]);
  });

  it("routes to the requested table", () => {
    const path = build("/project/p1/traces", "contains", { target: "traces" });
    expect(path.startsWith("/project/p1/traces?")).toBe(true);
  });

  it("preserves the dateRange param", () => {
    const path = build(
      currentPathWith([], { dateRange: "All time" }),
      "contains",
    );
    const url = new URL(path, "https://x.local");
    expect(url.searchParams.get("dateRange")).toBe("All time");
  });

  it("toggles Include -> Exclude on the same value (replace, not AND)", () => {
    const path = build(
      currentPathWith([meta("scope", "contains", "alpha")]),
      "does not contain",
    );
    expect(filtersOf(path)).toEqual([
      meta("scope", "does not contain", "alpha"),
    ]);
  });

  it("toggles Exclude -> Include on the same value", () => {
    const path = build(
      currentPathWith([meta("scope", "does not contain", "alpha")]),
      "contains",
    );
    expect(filtersOf(path)).toEqual([meta("scope", "contains", "alpha")]);
  });

  it("is idempotent when re-adding the same clause", () => {
    const path = build(
      currentPathWith([meta("scope", "contains", "alpha")]),
      "contains",
    );
    expect(filtersOf(path)).toEqual([meta("scope", "contains", "alpha")]);
  });

  it("AND-merges clauses on a different key", () => {
    const path = build(
      currentPathWith([meta("env", "contains", "prod")]),
      "contains",
      { metadataKey: "scope", value: "alpha" },
    );
    expect(filtersOf(path)).toEqual([
      meta("env", "contains", "prod"),
      meta("scope", "contains", "alpha"),
    ]);
  });

  it("AND-merges clauses on the same key but a different value", () => {
    const path = build(
      currentPathWith([meta("scope", "contains", "alpha")]),
      "contains",
      { value: "beta" },
    );
    expect(filtersOf(path)).toEqual([
      meta("scope", "contains", "alpha"),
      meta("scope", "contains", "beta"),
    ]);
  });

  it("Include preserves a stricter '=' clause (no broadening)", () => {
    const path = build(
      currentPathWith([meta("scope", "=", "production")]),
      "contains",
      { value: "production" },
    );
    // `= production` is kept; the redundant `contains production` ANDs with it.
    expect(filtersOf(path)).toEqual([
      meta("scope", "=", "production"),
      meta("scope", "contains", "production"),
    ]);
  });

  it("Exclude drops a contradicting '=' clause on the same value", () => {
    const path = build(
      currentPathWith([meta("scope", "=", "production")]),
      "does not contain",
      { value: "production" },
    );
    // `= v AND does not contain v` is always false — the `=` must be dropped.
    expect(filtersOf(path)).toEqual([
      meta("scope", "does not contain", "production"),
    ]);
  });

  it("Exclude drops a contradicting 'starts with' clause on the same value", () => {
    const path = build(
      currentPathWith([meta("scope", "starts with", "production")]),
      "does not contain",
      { value: "production" },
    );
    expect(filtersOf(path)).toEqual([
      meta("scope", "does not contain", "production"),
    ]);
  });
});

const userFilter: FilterState[number] = {
  column: "userId",
  type: "string",
  operator: "=",
  value: "user",
};

describe("buildEventsTablePathForColumnFilter coverTime", () => {
  it("keeps a source row inside a stable window", () => {
    const now = Date.now();
    const recent = new URL(
      buildEventsTablePathForColumnFilter({
        currentPath: "/project/p1/traces",
        projectId: PROJECT,
        target: "traces",
        filter: userFilter,
        coverTime: new Date(now - 4 * 60_000),
      }),
      "https://x.local",
    );
    expect(recent.searchParams.get("dateRange")).toBe("30m");

    const old = new URL(
      buildEventsTablePathForColumnFilter({
        currentPath: "/project/p1/traces",
        projectId: PROJECT,
        target: "traces",
        filter: userFilter,
        coverTime: new Date(now - 200 * 24 * 60 * 60_000),
      }),
      "https://x.local",
    );
    const [from, to] = (old.searchParams.get("dateRange") ?? "")
      .split("-")
      .map(Number);
    expect(from).toBeLessThan(now - 200 * 24 * 60 * 60_000);
    expect(to).toBeGreaterThan(now - 200 * 24 * 60 * 60_000);
    expect(to - from).toBeLessThanOrEqual(2 * 24 * 60 * 60_000);
  });
});
