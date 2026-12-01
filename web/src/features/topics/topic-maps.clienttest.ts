import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import {
  nextQueryAfterTopicMapDelete,
  refreshTopicQueriesAfterDelete,
  resolveTopicMapSelection,
  topicNextRefitLabel,
  type TopicMapsOverview,
} from "./topic-maps";

const overview = {
  rules: [{ id: "support" }, { id: "checkout" }],
  analyses: [{ id: "refunds" }],
} as unknown as TopicMapsOverview;

describe("resolveTopicMapSelection", () => {
  it("opens the first rule without a map in the URL", () => {
    expect(resolveTopicMapSelection(overview, undefined)).toEqual({
      kind: "rule",
      id: "support",
    });
  });

  it("keeps a known analysis", () => {
    expect(resolveTopicMapSelection(overview, "analysis:refunds")).toEqual({
      kind: "analysis",
      id: "refunds",
    });
  });

  it("falls back to the first rule for a deleted map", () => {
    expect(resolveTopicMapSelection(overview, "analysis:gone")).toEqual({
      kind: "rule",
      id: "support",
    });
  });

  it("falls back to the first snapshot when no live maps remain", () => {
    const snapshotsOnly = {
      rules: [],
      analyses: [{ id: "refunds" }],
    } as unknown as TopicMapsOverview;
    expect(resolveTopicMapSelection(snapshotsOnly, "rule:deleted")).toEqual({
      kind: "analysis",
      id: "refunds",
    });
  });
});

describe("topicNextRefitLabel", () => {
  it("estimates the next nightly refit a whole number of days after the last", () => {
    const last = Date.parse("2026-11-17T04:12:00.000Z");
    expect(
      topicNextRefitLabel(new Date(last).toISOString(), last + 25 * 3_600_000),
    ).toBe("in about 23 hours");
  });
});

describe("refreshTopicQueriesAfterDelete", () => {
  it("cancels deleted-id polls without invalidating them while keeping run-scoped map fetches alive", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const mapKey = [
      ["topics", "map"],
      { input: { projectId: "p", runId: "run-keep" } },
    ];
    const matchesKey = [
      ["topics", "mapMatches"],
      { input: { projectId: "p", runId: "run-keep" } },
    ];
    const mapsKey = [["topics", "maps"], { input: { projectId: "p" } }];
    const deletedRuleKey = [
      ["topics", "currentResults"],
      { input: { projectId: "p", ruleId: "rule-deleted" } },
    ];
    const otherRuleKey = [
      ["topics", "currentResults"],
      { input: { projectId: "p", ruleId: "rule-keep" } },
    ];

    let mapSignal: AbortSignal | undefined;
    let resolveMap!: (value: string) => void;
    const mapFetch = queryClient.fetchQuery({
      queryKey: mapKey,
      queryFn: ({ signal }) => {
        mapSignal = signal;
        return new Promise<string>((resolve) => {
          resolveMap = resolve;
        });
      },
    });

    let matchesSignal: AbortSignal | undefined;
    let resolveMatches!: (value: string) => void;
    const matchesFetch = queryClient.fetchQuery({
      queryKey: matchesKey,
      queryFn: ({ signal }) => {
        matchesSignal = signal;
        return new Promise<string>((resolve) => {
          resolveMatches = resolve;
        });
      },
    });

    let mapsSignal: AbortSignal | undefined;
    const mapsFetch = queryClient
      .fetchQuery({
        queryKey: mapsKey,
        queryFn: ({ signal }) => {
          mapsSignal = signal;
          return new Promise<string>(() => {});
        },
      })
      .catch(() => undefined);

    let deletedRuleSignal: AbortSignal | undefined;
    const deletedRuleFetch = queryClient
      .fetchQuery({
        queryKey: deletedRuleKey,
        queryFn: ({ signal }) => {
          deletedRuleSignal = signal;
          return new Promise<string>(() => {});
        },
      })
      .catch(() => undefined);

    queryClient.setQueryData(otherRuleKey, { facets: [] });

    await refreshTopicQueriesAfterDelete(
      queryClient,
      [["topics"]],
      "rule-deleted",
    );

    expect(mapSignal?.aborted).toBe(false);
    expect(matchesSignal?.aborted).toBe(false);
    expect(mapsSignal?.aborted).toBe(true);
    expect(deletedRuleSignal?.aborted).toBe(true);
    expect(queryClient.getQueryState(deletedRuleKey)?.isInvalidated).toBe(
      false,
    );
    expect(queryClient.getQueryState(otherRuleKey)?.isInvalidated).toBe(true);

    resolveMap("geometry");
    resolveMatches("matches");
    await expect(mapFetch).resolves.toBe("geometry");
    await expect(matchesFetch).resolves.toBe("matches");
    await mapsFetch;
    await deletedRuleFetch;
    queryClient.clear();
  });
});

describe("nextQueryAfterTopicMapDelete", () => {
  it("clears executionId for a deleted snapshot even when another map is selected", () => {
    expect(
      nextQueryAfterTopicMapDelete(
        { projectId: "p", map: "rule:support", executionId: "snap-1" },
        { kind: "analysis", id: "snap-1" },
      ),
    ).toEqual({ projectId: "p", map: "rule:support" });
  });

  it("clears both map and executionId when deleting the selected snapshot", () => {
    expect(
      nextQueryAfterTopicMapDelete(
        { projectId: "p", map: "analysis:snap-1", executionId: "snap-1" },
        { kind: "analysis", id: "snap-1" },
      ),
    ).toEqual({ projectId: "p" });
  });

  it("returns null when the URL does not reference the deleted map", () => {
    expect(
      nextQueryAfterTopicMapDelete(
        { projectId: "p", map: "rule:support" },
        { kind: "rule", id: "checkout" },
      ),
    ).toBeNull();
  });
});
