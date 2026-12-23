// Topics adoption funnel: page -> setup flow -> map, then exploration.
// Metadata only: enums, counts and booleans. Never topic, facet, map or
// question names, filter values, search text, model ids or connection names.

import type { CaptureResult } from "posthog-js";

/** Added to every event, so funnels can count projects as well as users. */
type TopicsAnalyticsContext = {
  projectId: string;
  orgId: string;
  /** Topics read only the v4 events table. */
  isV4: true;
};

type TopicsSetupStep = "questions" | "traces" | "review";

export type TopicsPageState =
  | "landing"
  | "waiting_for_traces"
  | "setup_running"
  | "setup_failed"
  | "building"
  | "snapshot"
  /** Summaries remain, but every live map and snapshot was deleted. */
  | "no_maps"
  | "results";

type TopicsMapKind = "rule" | "analysis";

type TopicsGroupKind = "label" | "parent" | "other";

/** The visualization a topic was picked in; handheld screens have their own. */
type TopicsMapView =
  | "treemap"
  | "scatter"
  | "sankey"
  | "mobile_treemap"
  | "mobile_map";

type FacetUpdateMode = "going_forward" | "backfill";

export const FACET_UPDATE_TARGET_VERSION = 2;

type FacetUpdateProperties = {
  targetVersion: typeof FACET_UPDATE_TARGET_VERSION;
  /** Offered facets for views and opens; submitted facets for successful updates. */
  facetCount: number;
};

type FacetCreationProperties = {
  startMode: "scratch" | "duplicate";
  initialSource: ReturnType<typeof facetCreationSource>;
  /** The current draft may have been copied or cleared in the editor. */
  source: ReturnType<typeof facetCreationSource>;
};

type FacetBackfillProperties = {
  backfillChoice: FacetUpdateMode | "save_for_later" | "unavailable";
  /** Submitted size, not confirmation that a backfill ran. */
  requestedTraces: number | null;
};

type TopicsEventProperties = {
  /** Once per page mount, as soon as the page knows what it shows. */
  "topics:page_viewed": {
    pageState: TopicsPageState;
    canWrite: boolean;
    /** Maps and snapshots in the project. */
    mapCount: number;
  };
  "topics:setup_flow_opened": {
    hasConnection: boolean;
    /** False when the project already has a rule from an earlier setup. */
    isFirstSetup: boolean;
  };
  "topics:setup_flow_step_completed":
    | {
        step: "questions";
        questionCount: number;
        followsRecommendation: boolean;
        waitMinutes: number;
      }
    | { step: "traces"; samplePercent: number; filterCount: number };
  /** A step's Next failed. */
  "topics:setup_flow_error": {
    step: TopicsSetupStep;
    /** Models whose test call failed; empty for every other failure. */
    failedSlots: Array<"summary" | "embedding" | "clustering">;
  };
  /** Start analyzing succeeded and the first map's setup is running. */
  "topics:setup_flow_finished": {
    samplePercent: number;
    questionCount: number;
    filterCount: number;
  };
  /** The dialog where the user requested a processing estimate. */
  "topics:cost_estimate_started": {
    source: "setup" | "new_map" | "edit_map" | "snapshot";
  };
  /** Once per page mount and map, when the map has topics. */
  "topics:map_viewed": {
    mapKind: TopicsMapKind;
    /** Topics across every facet of the map, Unassigned excluded. */
    topicCount: number;
    facetCount: number;
  };
  "topics:map_created": {
    filterCount: number;
    facetCount: number;
    samplePercent: number;
  };
  "topics:map_refreshed": {
    filterCount: number;
    facetCount: number;
    /** Minutes since the map's previous refit; null before its first fit. */
    minutesSinceLastRefit: number | null;
  };
  "topics:snapshot_started": {
    filterCount: number;
    facetCount: number;
    windowDays: number;
    /** Traces the snapshot summarizes first; 0 uses stored summaries only. */
    summarizeCount: number;
  };
  "topics:map_selected": { mapKind: TopicsMapKind; mapCount: number };
  /** Once per page mount, when the update button is in view. */
  "topics:facet_update_offer_viewed": FacetUpdateProperties;
  "topics:facet_update_dialog_opened": FacetUpdateProperties;
  "topics:facet_update_applied": FacetUpdateProperties & {
    /** Submitted choice, even when no live map remains to backfill. */
    requestedMode: FacetUpdateMode;
    /** Server-confirmed outcome; backfill means queued, not completed. */
    mode: FacetUpdateMode;
  };
  "topics:facet_creation_started": FacetCreationProperties;
  "topics:facet_creation_test_started": FacetCreationProperties;
  "topics:facet_creation_saved": FacetCreationProperties;
  "topics:facet_creation_backfill_chosen": FacetCreationProperties &
    FacetBackfillProperties;
  "topics:topic_selected": {
    view: TopicsMapView;
    surface: "tile" | "row" | "map";
    isUnassigned: boolean;
  };
  "topics:results_view_select": {
    view: string;
    previousView: string;
    surface?: "mobile";
  };
  /** A group of topics selected on the treemap or zoomed into on the scatter, from its tile, map zone, rail or the groups menu. */
  "topics:group_opened": { view: TopicsMapView; groupKind: TopicsGroupKind };
  /** A group shown or collapsed in the user's own view. */
  "topics:group_visibility_changed": {
    shown: boolean;
    groupKind: TopicsGroupKind;
  };
  "topics:group_layout_changed": { layout: "groups" | "topics" };
  /** Generated parent topics switched on or off for the user's view. */
  "topics:group_by_parent_changed": { grouped: boolean };
  /** Tracing pulse chart topic stripe. */
  "topics:stripe_toggle": { isSelected: boolean; topicCount: number };
  /** "Give feedback" on the Topics page, opening the support form. */
  "topics:feedback_open": Record<string, never>;
};

export type TopicsEventName = keyof TopicsEventProperties;

/** What a call site passes; `useTopicsCapture` adds the context. */
export type TopicsEventInput<E extends TopicsEventName> =
  TopicsEventProperties[E];

export type TopicsEventMap = {
  [E in TopicsEventName]: TopicsEventProperties[E] & TopicsAnalyticsContext;
};

export function facetCreationSource(
  facet: { isBuiltIn: boolean; name: string } | undefined,
) {
  if (!facet) return "scratch";
  if (!facet.isBuiltIn) return "custom";
  switch (facet.name) {
    case "Intent":
      return "intent";
    case "Sentiment":
      return "sentiment";
    case "Outcome":
      return "outcome";
    case "Issues":
      return "issues";
    default:
      return "other_builtin";
  }
}

export function facetBackfillProperties(
  rules: readonly { id: string; enabled?: boolean }[],
  submit?: { ruleIds: readonly string[]; backfillTraces: number | null },
): FacetBackfillProperties {
  const available = rules.some(
    (rule) =>
      rule.enabled !== false && (!submit || submit.ruleIds.includes(rule.id)),
  );
  const requestedTraces = submit?.backfillTraces ?? null;
  if (!available) return { backfillChoice: "unavailable", requestedTraces };
  if (!submit) return { backfillChoice: "save_for_later", requestedTraces };
  return {
    backfillChoice: requestedTraces === null ? "going_forward" : "backfill",
    requestedTraces,
  };
}

/** PostHog adds page links (including ?from=<facet id>) after capture. */
export function stripFacetCreationPageProperties(
  event: CaptureResult,
): CaptureResult {
  if (!event.event.startsWith("topics:facet_creation_")) return event;
  const strip = (props: CaptureResult["properties"]) =>
    Object.fromEntries(
      Object.entries(props).filter(
        ([key]) => !/(url|pathname|referrer|title)$/i.test(key),
      ),
    );
  return {
    ...event,
    properties: strip(event.properties),
    $set: event.$set && strip(event.$set),
    $set_once: event.$set_once && strip(event.$set_once),
  };
}

export function facetUpdateAppliedProperties(
  input: { mode: FacetUpdateMode },
  result: { backfill: boolean },
  facetCount: number,
): TopicsEventInput<"topics:facet_update_applied"> {
  return {
    targetVersion: FACET_UPDATE_TARGET_VERSION,
    facetCount,
    requestedMode: input.mode,
    mode: result.backfill ? "backfill" : "going_forward",
  };
}

/** Metadata-only payload for `topics:map_refreshed` from a live map's config. */
export function mapRefreshedProperties(
  rule: {
    filter: readonly unknown[];
    facetIds: readonly string[];
    lastRefitAt: string | null;
  },
  now: number,
): TopicsEventInput<"topics:map_refreshed"> {
  const lastRefitMs = rule.lastRefitAt
    ? Date.parse(rule.lastRefitAt)
    : Number.NaN;
  return {
    filterCount: rule.filter.length,
    facetCount: rule.facetIds.length,
    minutesSinceLastRefit: Number.isFinite(lastRefitMs)
      ? Math.max(0, Math.round((now - lastRefitMs) / 60_000))
      : null,
  };
}
