import { expect, it } from "vitest";
import {
  facetBackfillProperties,
  facetCreationSource,
  facetUpdateAppliedProperties,
  stripFacetCreationPageProperties,
} from "./topicsAnalytics";

it("only attributes known built-ins, even if a custom facet shares their name", () => {
  const facet = { id: "private-id", name: "Intent", isBuiltIn: true };
  expect(facetCreationSource(undefined)).toBe("scratch");
  expect(facetCreationSource(facet)).toBe("intent");
  expect(facetCreationSource({ ...facet, isBuiltIn: false })).toBe("custom");
  expect(facetCreationSource({ ...facet, name: "private" })).toBe(
    "other_builtin",
  );
});

it("distinguishes paused-only selections from declining a backfill", () => {
  const rules = [{ id: "paused", enabled: false }, { id: "active" }];
  const submit = { ruleIds: ["paused"], backfillTraces: 500 } as const;
  expect(facetBackfillProperties(rules, submit)).toEqual({
    backfillChoice: "unavailable",
    requestedTraces: 500,
  });
  expect(
    facetBackfillProperties(rules, {
      ...submit,
      ruleIds: ["paused", "active"],
    }),
  ).toEqual({ backfillChoice: "backfill", requestedTraces: 500 });
  expect(
    facetBackfillProperties(rules, {
      ruleIds: ["active"],
      backfillTraces: null,
    }),
  ).toEqual({
    backfillChoice: "going_forward",
    requestedTraces: null,
  });
  expect(facetBackfillProperties(rules).backfillChoice).toBe("save_for_later");
  expect(facetBackfillProperties([]).backfillChoice).toBe("unavailable");
});

it("removes facet links from SDK-added metadata only on creation events", () => {
  const url = "/project/p/topics/facets/new?from=private-id";
  const event = {
    uuid: "event-id",
    event: "topics:facet_creation_started",
    properties: {
      source: "custom",
      $current_url: url,
      $session_entry_url: url,
    },
    $set_once: { $initial_referrer: url },
  };
  const other = { ...event, event: "topics:page_viewed" };
  expect(stripFacetCreationPageProperties(other)).toBe(other);
  const sanitized = stripFacetCreationPageProperties(event);
  expect(sanitized.properties).toEqual({ source: "custom" });
  expect(sanitized.$set_once).toEqual({});
  expect(event.properties.$current_url).toBe(url);
  expect(event.$set_once.$initial_referrer).toBe(url);
});

it("keeps a requested backfill distinct from a forward-only result without sending facet IDs", () => {
  const input = { mode: "backfill", facetIds: ["private-id"] } as const;
  expect(facetUpdateAppliedProperties(input, { backfill: false }, 1)).toEqual({
    targetVersion: 2,
    facetCount: 1,
    requestedMode: "backfill",
    mode: "going_forward",
  });
});
