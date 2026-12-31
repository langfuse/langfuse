type RunKind = "nightly" | "online";

export type PrototypeIteration =
  | "v1-morphing-bar"
  | "v2-persistent-scrubber"
  | "v3-quiet-opt-in";

export type ClusteringRun = {
  id: string;
  isoDate: string;
  timestampIso: string;
  shortLabel: string;
  fullLabel: string;
  kind: RunKind;
  unassignedCount: number;
};

export type ComparePreset = "1d" | "7d" | "14d" | "custom";

export type GrowthFilter = "all" | "new" | "growing" | "shrinking";

export type TopicSortKey =
  | "volume"
  | "growth_desc"
  | "growth_asc"
  | "new_first";

export type ViewMode = "treemap" | "scatter";

type RunPoint = {
  count: number;
  center: { x: number; y: number };
  spread: { rx: number; ry: number };
  continuity?: "new" | "continued" | "split";
  splitFromName?: string;
};

type TraceRow = {
  traceId: string;
  timestamp: string;
  summary: string;
};

type TimeSeriesTopic = {
  id: string;
  name: string;
  description: string;
  colorRank: number;
  firstSeenRunId: string;
  byRun: Record<string, RunPoint>;
  traces: TraceRow[];
};

export type DisappearedTopicEntry = {
  topic: TimeSeriesTopic;
  baselineCount: number;
  lastSeenRunId: string;
  lastSeenLabel: string;
  disappearedAtLabel: string;
  reasonHint?: string;
};

export type EvaluatedTopic = {
  topic: TimeSeriesTopic;
  count: number;
  share: number;
  center: { x: number; y: number };
  spread: { rx: number; ry: number };
  baselineCount: number | null;
  baselineShare: number | null;
  deltaCount: number | null;
  deltaPct: number | null;
  status: "new" | "growing" | "shrinking" | "steady" | "split" | "none";
  deltaLabel: string | null;
  splitFromName?: string;
  sparkline: { runId: string; shortLabel: string; count: number }[];
};

export const ITERATION_META: readonly {
  id: PrototypeIteration;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: "v1-morphing-bar",
    shortLabel: "V1 · Morphing bar",
    description:
      "Single bar below facets: Compare to + Show diff + New/Growing/Shrinking/Disappeared (hover) on the left/center; Time machine morphs the same bar in place.",
  },
  {
    id: "v2-persistent-scrubber",
    shortLabel: "V2 · Bar + bottom scrubber",
    description:
      "Same diff bar below facets, while Time machine docks the full timeline below the map so you can scrub runs and filter simultaneously.",
  },
  {
    id: "v3-quiet-opt-in",
    shortLabel: "V3 · Quiet opt-in default",
    description:
      "Starts with Show diff off (minimal hairline bar); enabling Show diff or picking a Compare baseline reveals filters, tile indicators, and hoverable header deltas.",
  },
] as const;

export const CLUSTERING_RUNS: readonly ClusteringRun[] = [
  {
    id: "run-nov-23",
    isoDate: "2026-11-23",
    timestampIso: "2026-11-23T04:00:00+01:00",
    shortLabel: "Nov 23",
    fullLabel: "Nov 23, 04:00 CET",
    kind: "nightly",
    unassignedCount: 92,
  },
  {
    id: "run-nov-26",
    isoDate: "2026-11-26",
    timestampIso: "2026-11-26T04:00:00+01:00",
    shortLabel: "Nov 26",
    fullLabel: "Nov 26, 04:00 CET",
    kind: "nightly",
    unassignedCount: 89,
  },
  {
    id: "run-nov-30",
    isoDate: "2026-11-30",
    timestampIso: "2026-11-30T04:00:00+01:00",
    shortLabel: "Nov 30",
    fullLabel: "Nov 30, 04:00 CET",
    kind: "nightly",
    unassignedCount: 88,
  },
  {
    id: "run-dec-02",
    isoDate: "2026-12-02",
    timestampIso: "2026-12-02T04:00:00+01:00",
    shortLabel: "Dec 2",
    fullLabel: "Dec 2, 04:00 CET",
    kind: "nightly",
    unassignedCount: 85,
  },
  {
    id: "run-dec-04",
    isoDate: "2026-12-04",
    timestampIso: "2026-12-04T04:00:00+01:00",
    shortLabel: "Dec 4",
    fullLabel: "Dec 4, 04:00 CET",
    kind: "nightly",
    unassignedCount: 86,
  },
  {
    id: "run-dec-06",
    isoDate: "2026-12-06",
    timestampIso: "2026-12-06T04:00:00+01:00",
    shortLabel: "Dec 6",
    fullLabel: "Dec 6, 04:00 CET",
    kind: "nightly",
    unassignedCount: 82,
  },
  {
    id: "run-dec-06-online",
    isoDate: "2026-12-06",
    timestampIso: "2026-12-06T16:00:00+01:00",
    shortLabel: "Dec 6 · 16:00",
    fullLabel: "Dec 6, 16:00 CET",
    kind: "online",
    unassignedCount: 94,
  },
  {
    id: "run-dec-07",
    isoDate: "2026-12-07",
    timestampIso: "2026-12-07T04:00:00+01:00",
    shortLabel: "Dec 7",
    fullLabel: "Dec 7, 04:00 CET (Latest)",
    kind: "nightly",
    unassignedCount: 84,
  },
] as const;

const TIME_SERIES_TOPICS: readonly TimeSeriesTopic[] = [
  {
    id: "oauth-sso-loop",
    name: "OAuth callback loop on SSO redirect",
    description:
      "Users returning from SAML/OIDC sign-in get redirected back to /login repeatedly with missing session state.",
    colorRank: 0,
    firstSeenRunId: "run-dec-06-online",
    byRun: {
      "run-nov-23": {
        count: 0,
        center: { x: -46, y: 24 },
        spread: { rx: 6, ry: 5 },
      },
      "run-nov-26": {
        count: 0,
        center: { x: -46, y: 24 },
        spread: { rx: 6, ry: 5 },
      },
      "run-nov-30": {
        count: 0,
        center: { x: -46, y: 24 },
        spread: { rx: 6, ry: 5 },
      },
      "run-dec-02": {
        count: 0,
        center: { x: -46, y: 24 },
        spread: { rx: 6, ry: 5 },
      },
      "run-dec-04": {
        count: 0,
        center: { x: -46, y: 24 },
        spread: { rx: 6, ry: 5 },
      },
      "run-dec-06": {
        count: 0,
        center: { x: -46, y: 24 },
        spread: { rx: 6, ry: 5 },
      },
      "run-dec-06-online": {
        count: 18,
        center: { x: -46, y: 24 },
        spread: { rx: 7, ry: 5.5 },
        continuity: "new",
      },
      "run-dec-07": {
        count: 94,
        center: { x: -46, y: 24 },
        spread: { rx: 10, ry: 7.5 },
        continuity: "new",
      },
    },
    traces: [
      {
        traceId: "tr_9f4a21c8",
        timestamp: "Dec 7 · 06:42",
        summary:
          "Assistant troubleshoots SSO sign-in; callback redirects back to /login three times and drops PKCE state cookie.",
      },
      {
        traceId: "tr_8b19e04f",
        timestamp: "Dec 7 · 05:51",
        summary:
          "Workspace admin reports repeated redirect loop between IdP login screen and callback endpoint.",
      },
      {
        traceId: "tr_7c02ab91",
        timestamp: "Dec 7 · 03:18",
        summary:
          "Auth check fails with missing cross-site session state on Safari during OAuth callback.",
      },
    ],
  },
  {
    id: "json-schema-truncation",
    name: "JSON schema truncation on tool retry",
    description:
      "Structured output tool calls truncate mid-object during automatic retry loops, triggering parser errors.",
    colorRank: 4,
    firstSeenRunId: "run-dec-07",
    byRun: {
      "run-nov-23": {
        count: 0,
        center: { x: 46, y: 26 },
        spread: { rx: 6, ry: 5 },
      },
      "run-nov-26": {
        count: 0,
        center: { x: 46, y: 26 },
        spread: { rx: 6, ry: 5 },
      },
      "run-nov-30": {
        count: 0,
        center: { x: 46, y: 26 },
        spread: { rx: 6, ry: 5 },
      },
      "run-dec-02": {
        count: 0,
        center: { x: 46, y: 26 },
        spread: { rx: 6, ry: 5 },
      },
      "run-dec-04": {
        count: 0,
        center: { x: 46, y: 26 },
        spread: { rx: 6, ry: 5 },
      },
      "run-dec-06": {
        count: 0,
        center: { x: 46, y: 26 },
        spread: { rx: 6, ry: 5 },
      },
      "run-dec-06-online": {
        count: 0,
        center: { x: 46, y: 26 },
        spread: { rx: 6, ry: 5 },
      },
      "run-dec-07": {
        count: 48,
        center: { x: 46, y: 26 },
        spread: { rx: 9, ry: 7 },
        continuity: "new",
      },
    },
    traces: [
      {
        traceId: "tr_5a88c19e",
        timestamp: "Dec 7 · 06:19",
        summary:
          "Agent retries structured patch tool twice; JSON payload truncates mid-array at token limit.",
      },
      {
        traceId: "tr_4d71f32a",
        timestamp: "Dec 7 · 04:40",
        summary:
          "Schema parser fails with unexpected EOF after retry returns partial JSON object.",
      },
    ],
  },
  {
    id: "stale-rag-kb",
    name: "Outdated pricing returned in answers",
    description:
      "Support assistant retrieves archived pricing docs and quotes deprecated seat tiers instead of current plans.",
    colorRank: 1,
    firstSeenRunId: "run-nov-23",
    byRun: {
      "run-nov-23": {
        count: 54,
        center: { x: -46, y: -6 },
        spread: { rx: 9, ry: 7 },
      },
      "run-nov-26": {
        count: 58,
        center: { x: -46, y: -7 },
        spread: { rx: 9.5, ry: 7.5 },
      },
      "run-nov-30": {
        count: 68,
        center: { x: -47, y: -7 },
        spread: { rx: 10, ry: 8 },
      },
      "run-dec-02": {
        count: 74,
        center: { x: -47, y: -6 },
        spread: { rx: 10.5, ry: 8 },
      },
      "run-dec-04": {
        count: 82,
        center: { x: -48, y: -6 },
        spread: { rx: 11, ry: 8.5 },
      },
      "run-dec-06": {
        count: 76,
        center: { x: -47, y: -7 },
        spread: { rx: 10.5, ry: 8 },
      },
      "run-dec-06-online": {
        count: 122,
        center: { x: -48, y: -6 },
        spread: { rx: 12.5, ry: 9.5 },
      },
      "run-dec-07": {
        count: 188,
        center: { x: -48, y: -6 },
        spread: { rx: 14, ry: 11 },
      },
    },
    traces: [
      {
        traceId: "tr_2c91b74e",
        timestamp: "Dec 7 · 06:51",
        summary:
          "Quotes legacy $49/seat Enterprise tier from archived pricing chunk instead of current usage plan.",
      },
      {
        traceId: "tr_1e62d88a",
        timestamp: "Dec 7 · 06:04",
        summary:
          "Answers Pro retention question using deprecated table that disagrees with billing calculator.",
      },
      {
        traceId: "tr_0a44e19c",
        timestamp: "Dec 6 · 18:15",
        summary:
          "Retriever ranks older pricing FAQ above current pricing documentation.",
      },
    ],
  },
  {
    id: "sql-timeout-large-org",
    name: "Analytics query timeout on wide date range",
    description:
      "NL-to-SQL assistant generates unscoped 90-day queries that hit the 30s query timeout on high-volume projects.",
    colorRank: 2,
    firstSeenRunId: "run-nov-23",
    byRun: {
      "run-nov-23": {
        count: 46,
        center: { x: 40, y: 8 },
        spread: { rx: 8.5, ry: 6.5 },
      },
      "run-nov-26": {
        count: 52,
        center: { x: 40, y: 8 },
        spread: { rx: 9, ry: 7 },
      },
      "run-nov-30": {
        count: 64,
        center: { x: 41, y: 9 },
        spread: { rx: 9.5, ry: 7.5 },
      },
      "run-dec-02": {
        count: 68,
        center: { x: 41, y: 9 },
        spread: { rx: 10, ry: 7.5 },
      },
      "run-dec-04": {
        count: 72,
        center: { x: 41, y: 9 },
        spread: { rx: 10, ry: 8 },
      },
      "run-dec-06": {
        count: 75,
        center: { x: 41, y: 9 },
        spread: { rx: 10, ry: 8 },
      },
      "run-dec-06-online": {
        count: 96,
        center: { x: 42, y: 10 },
        spread: { rx: 11, ry: 8.5 },
      },
      "run-dec-07": {
        count: 124,
        center: { x: 42, y: 10 },
        spread: { rx: 12, ry: 9 },
      },
    },
    traces: [
      {
        traceId: "tr_91d3f20c",
        timestamp: "Dec 7 · 06:33",
        summary:
          "Generated ClickHouse query omits partition filter on 90-day cost breakdown and hits 30.0s timeout.",
      },
      {
        traceId: "tr_82a7c11b",
        timestamp: "Dec 7 · 05:47",
        summary:
          "Weekly KPI prompt runs full-table scan across 48M observations and retries identical SQL once.",
      },
    ],
  },
  {
    id: "tool-timeout-rate-limit",
    name: "Tool timeout & rate limit",
    description:
      "Combined upstream tool timeouts and provider rate-limit errors prior to splitting into separate clusters on Dec 7.",
    colorRank: 3,
    firstSeenRunId: "run-nov-23",
    byRun: {
      "run-nov-23": {
        count: 142,
        center: { x: -8, y: 24 },
        spread: { rx: 13.5, ry: 9.5 },
      },
      "run-nov-26": {
        count: 148,
        center: { x: -8, y: 24 },
        spread: { rx: 14, ry: 9.5 },
      },
      "run-nov-30": {
        count: 152,
        center: { x: -8, y: 24 },
        spread: { rx: 14, ry: 10 },
      },
      "run-dec-02": {
        count: 156,
        center: { x: -8, y: 24 },
        spread: { rx: 14, ry: 10 },
      },
      "run-dec-04": {
        count: 160,
        center: { x: -8, y: 24 },
        spread: { rx: 14, ry: 10 },
      },
      "run-dec-06": {
        count: 164,
        center: { x: -8, y: 24 },
        spread: { rx: 14.5, ry: 10 },
      },
      "run-dec-06-online": {
        count: 174,
        center: { x: -8, y: 24 },
        spread: { rx: 15, ry: 10.5 },
      },
      "run-dec-07": {
        count: 0,
        center: { x: -8, y: 24 },
        spread: { rx: 14, ry: 10 },
      },
    },
    traces: [
      {
        traceId: "tr_46b2e71c",
        timestamp: "Dec 6 · 14:20",
        summary:
          "Upstream provider 429 burst and slow remote tool reads grouped under combined timeout/rate-limit cluster.",
      },
    ],
  },
  {
    id: "bedrock-429-throttle",
    name: "Provider 429 rate-limit bursts",
    description:
      "Model invocation requests return 429 ThrottlingException during batch evaluation spikes.",
    colorRank: 3,
    firstSeenRunId: "run-dec-07",
    byRun: {
      "run-nov-23": {
        count: 0,
        center: { x: -24, y: 28 },
        spread: { rx: 9, ry: 7 },
      },
      "run-nov-26": {
        count: 0,
        center: { x: -24, y: 28 },
        spread: { rx: 9, ry: 7 },
      },
      "run-nov-30": {
        count: 0,
        center: { x: -24, y: 28 },
        spread: { rx: 9, ry: 7 },
      },
      "run-dec-02": {
        count: 0,
        center: { x: -24, y: 28 },
        spread: { rx: 9, ry: 7 },
      },
      "run-dec-04": {
        count: 0,
        center: { x: -24, y: 28 },
        spread: { rx: 9, ry: 7 },
      },
      "run-dec-06": {
        count: 0,
        center: { x: -24, y: 28 },
        spread: { rx: 9, ry: 7 },
      },
      "run-dec-06-online": {
        count: 0,
        center: { x: -24, y: 28 },
        spread: { rx: 9, ry: 7 },
      },
      "run-dec-07": {
        count: 106,
        center: { x: -22, y: 28 },
        spread: { rx: 11, ry: 8 },
        continuity: "split",
        splitFromName: "Tool timeout & rate limit",
      },
    },
    traces: [
      {
        traceId: "tr_64e1a80f",
        timestamp: "Dec 7 · 06:28",
        summary:
          "Provider returns ThrottlingException (429) on 6 concurrent evaluator calls with no region fallback.",
      },
      {
        traceId: "tr_55c0d92a",
        timestamp: "Dec 7 · 05:14",
        summary:
          "Batch eval run exhausts TPM quota and fails after two immediate retries.",
      },
    ],
  },
  {
    id: "mcp-read-timeout",
    name: "MCP server read timeout",
    description:
      "External MCP tool servers exceed 15s on HTTP/SSE reads, leaving agent turns stalled.",
    colorRank: 5,
    firstSeenRunId: "run-dec-07",
    byRun: {
      "run-nov-23": {
        count: 0,
        center: { x: 10, y: 30 },
        spread: { rx: 9, ry: 7 },
      },
      "run-nov-26": {
        count: 0,
        center: { x: 10, y: 30 },
        spread: { rx: 9, ry: 7 },
      },
      "run-nov-30": {
        count: 0,
        center: { x: 10, y: 30 },
        spread: { rx: 9, ry: 7 },
      },
      "run-dec-02": {
        count: 0,
        center: { x: 10, y: 30 },
        spread: { rx: 9, ry: 7 },
      },
      "run-dec-04": {
        count: 0,
        center: { x: 10, y: 30 },
        spread: { rx: 9, ry: 7 },
      },
      "run-dec-06": {
        count: 0,
        center: { x: 10, y: 30 },
        spread: { rx: 9, ry: 7 },
      },
      "run-dec-06-online": {
        count: 0,
        center: { x: 10, y: 30 },
        spread: { rx: 9, ry: 7 },
      },
      "run-dec-07": {
        count: 78,
        center: { x: 10, y: 30 },
        spread: { rx: 10, ry: 8 },
        continuity: "split",
        splitFromName: "Tool timeout & rate limit",
      },
    },
    traces: [
      {
        traceId: "tr_37a9b18d",
        timestamp: "Dec 7 · 06:15",
        summary:
          "Remote MCP tool call waits 15s for streamable HTTP response before aborting.",
      },
      {
        traceId: "tr_28f4c63e",
        timestamp: "Dec 7 · 04:52",
        summary:
          "MCP connector read timeout leaves assistant replying with an incomplete issue list.",
      },
    ],
  },
  {
    id: "missing-context-followups",
    name: "Missing conversation history on follow-up",
    description:
      "Multi-turn replies lose earlier user constraints after context window compaction.",
    colorRank: 0,
    firstSeenRunId: "run-nov-23",
    byRun: {
      "run-nov-23": {
        count: 174,
        center: { x: -16, y: -24 },
        spread: { rx: 13.5, ry: 10 },
      },
      "run-nov-26": {
        count: 170,
        center: { x: -16, y: -24 },
        spread: { rx: 13, ry: 10 },
      },
      "run-nov-30": {
        count: 172,
        center: { x: -16, y: -24 },
        spread: { rx: 13, ry: 10 },
      },
      "run-dec-02": {
        count: 166,
        center: { x: -16, y: -24 },
        spread: { rx: 13, ry: 10 },
      },
      "run-dec-04": {
        count: 168,
        center: { x: -16, y: -24 },
        spread: { rx: 13, ry: 10 },
      },
      "run-dec-06": {
        count: 164,
        center: { x: -16, y: -24 },
        spread: { rx: 13, ry: 10 },
      },
      "run-dec-06-online": {
        count: 166,
        center: { x: -16, y: -24 },
        spread: { rx: 13, ry: 10 },
      },
      "run-dec-07": {
        count: 168,
        center: { x: -16, y: -24 },
        spread: { rx: 13, ry: 10 },
      },
    },
    traces: [
      {
        traceId: "tr_e5f6a7b8",
        timestamp: "Dec 7 · 06:11",
        summary:
          "Follow-up asks to switch language to Python; assistant drops repo path specified in turn 1.",
      },
    ],
  },
  {
    id: "hallucinated-cli-flags",
    name: "Invented CLI flags in code suggestions",
    description:
      "Coding agent suggests non-existent CLI options for SDK setup and migration commands.",
    colorRank: 1,
    firstSeenRunId: "run-nov-23",
    byRun: {
      "run-nov-23": {
        count: 132,
        center: { x: 14, y: -4 },
        spread: { rx: 11.5, ry: 8.5 },
      },
      "run-nov-26": {
        count: 136,
        center: { x: 14, y: -4 },
        spread: { rx: 12, ry: 9 },
      },
      "run-nov-30": {
        count: 135,
        center: { x: 14, y: -4 },
        spread: { rx: 12, ry: 9 },
      },
      "run-dec-02": {
        count: 140,
        center: { x: 14, y: -4 },
        spread: { rx: 12, ry: 9 },
      },
      "run-dec-04": {
        count: 138,
        center: { x: 14, y: -4 },
        spread: { rx: 12, ry: 9 },
      },
      "run-dec-06": {
        count: 139,
        center: { x: 14, y: -4 },
        spread: { rx: 12, ry: 9 },
      },
      "run-dec-06-online": {
        count: 140,
        center: { x: 14, y: -4 },
        spread: { rx: 12, ry: 9 },
      },
      "run-dec-07": {
        count: 142,
        center: { x: 14, y: -4 },
        spread: { rx: 12, ry: 9 },
      },
    },
    traces: [
      {
        traceId: "tr_1122aabb",
        timestamp: "Dec 7 · 05:58",
        summary:
          "Suggests `pnpm prisma migrate --auto-seed` flag which fails with unknown option.",
      },
    ],
  },
  {
    id: "permission-denied-workspace",
    name: "Workspace RBAC permission errors",
    description:
      "Read-only members trigger write tool calls and receive generic 403 responses without role guidance.",
    colorRank: 2,
    firstSeenRunId: "run-nov-23",
    byRun: {
      "run-nov-23": {
        count: 124,
        center: { x: -46, y: -30 },
        spread: { rx: 11.5, ry: 8 },
      },
      "run-nov-26": {
        count: 120,
        center: { x: -46, y: -30 },
        spread: { rx: 11, ry: 8 },
      },
      "run-nov-30": {
        count: 118,
        center: { x: -46, y: -30 },
        spread: { rx: 11, ry: 8 },
      },
      "run-dec-02": {
        count: 122,
        center: { x: -46, y: -30 },
        spread: { rx: 11, ry: 8 },
      },
      "run-dec-04": {
        count: 119,
        center: { x: -46, y: -30 },
        spread: { rx: 11, ry: 8 },
      },
      "run-dec-06": {
        count: 120,
        center: { x: -46, y: -30 },
        spread: { rx: 11, ry: 8 },
      },
      "run-dec-06-online": {
        count: 118,
        center: { x: -46, y: -30 },
        spread: { rx: 11, ry: 8 },
      },
      "run-dec-07": {
        count: 116,
        center: { x: -46, y: -30 },
        spread: { rx: 11, ry: 8 },
      },
    },
    traces: [
      {
        traceId: "tr_3344ccdd",
        timestamp: "Dec 7 · 05:22",
        summary:
          "Viewer-role user asks assistant to create a dataset item; tool returns 403.",
      },
    ],
  },
  {
    id: "legacy-webhook-retry",
    name: "Duplicate webhook delivery retries",
    description:
      "Outbound alert webhooks send duplicate payloads when downstream endpoints respond slowly.",
    colorRank: 7,
    firstSeenRunId: "run-nov-23",
    byRun: {
      "run-nov-23": {
        count: 114,
        center: { x: 18, y: -32 },
        spread: { rx: 11.5, ry: 8 },
      },
      "run-nov-26": {
        count: 108,
        center: { x: 18, y: -32 },
        spread: { rx: 11, ry: 8 },
      },
      "run-nov-30": {
        count: 98,
        center: { x: 18, y: -32 },
        spread: { rx: 10.5, ry: 7.5 },
      },
      "run-dec-02": {
        count: 90,
        center: { x: 18, y: -33 },
        spread: { rx: 10, ry: 7 },
      },
      "run-dec-04": {
        count: 84,
        center: { x: 18, y: -33 },
        spread: { rx: 9.5, ry: 7 },
      },
      "run-dec-06": {
        count: 72,
        center: { x: 18, y: -33 },
        spread: { rx: 9, ry: 6.5 },
      },
      "run-dec-06-online": {
        count: 51,
        center: { x: 18, y: -34 },
        spread: { rx: 8.5, ry: 6 },
      },
      "run-dec-07": {
        count: 34,
        center: { x: 18, y: -34 },
        spread: { rx: 7.5, ry: 5.5 },
      },
    },
    traces: [
      {
        traceId: "tr_c3d4e5f6",
        timestamp: "Dec 7 · 04:12",
        summary:
          "Legacy webhook consumer receives duplicate alert after slow 200 OK acknowledgement.",
      },
    ],
  },
  {
    id: "stripe-webhook-502",
    name: "Billing webhook 502 handshake errors",
    description:
      "Billing status lookups return upstream 502 responses during elevated webhook error periods.",
    colorRank: 6,
    firstSeenRunId: "run-nov-23",
    byRun: {
      "run-nov-23": {
        count: 24,
        center: { x: 50, y: -26 },
        spread: { rx: 7.5, ry: 5.5 },
      },
      "run-nov-26": {
        count: 20,
        center: { x: 50, y: -26 },
        spread: { rx: 7, ry: 5.5 },
      },
      "run-nov-30": {
        count: 18,
        center: { x: 50, y: -26 },
        spread: { rx: 7, ry: 5 },
      },
      "run-dec-02": {
        count: 42,
        center: { x: 50, y: -26 },
        spread: { rx: 8.5, ry: 6.5 },
      },
      "run-dec-04": {
        count: 58,
        center: { x: 50, y: -26 },
        spread: { rx: 9.5, ry: 7 },
      },
      "run-dec-06": {
        count: 62,
        center: { x: 50, y: -26 },
        spread: { rx: 10, ry: 7 },
      },
      "run-dec-06-online": {
        count: 19,
        center: { x: 50, y: -26 },
        spread: { rx: 7, ry: 5.5 },
      },
      "run-dec-07": {
        count: 0,
        center: { x: 50, y: -26 },
        spread: { rx: 7, ry: 5 },
      },
    },
    traces: [
      {
        traceId: "tr_9911drop1",
        timestamp: "Dec 6 · 19:34",
        summary:
          "Invoice status lookup returned HTTP 502 from billing webhook endpoint.",
      },
    ],
  },
  {
    id: "eu-coldstart-latency",
    name: "EU worker cold-start latency spikes",
    description:
      "First-token latency exceeded 12s during early-morning autoscaler scale-from-zero transitions.",
    colorRank: 5,
    firstSeenRunId: "run-nov-23",
    byRun: {
      "run-nov-23": {
        count: 38,
        center: { x: -58, y: -22 },
        spread: { rx: 8, ry: 6 },
      },
      "run-nov-26": {
        count: 34,
        center: { x: -58, y: -22 },
        spread: { rx: 8, ry: 6 },
      },
      "run-nov-30": {
        count: 31,
        center: { x: -58, y: -22 },
        spread: { rx: 7.5, ry: 5.5 },
      },
      "run-dec-02": {
        count: 29,
        center: { x: -58, y: -22 },
        spread: { rx: 7.5, ry: 5.5 },
      },
      "run-dec-04": {
        count: 26,
        center: { x: -58, y: -22 },
        spread: { rx: 7, ry: 5.5 },
      },
      "run-dec-06": {
        count: 0,
        center: { x: -58, y: -22 },
        spread: { rx: 7, ry: 5.5 },
      },
      "run-dec-06-online": {
        count: 0,
        center: { x: -58, y: -22 },
        spread: { rx: 7, ry: 5.5 },
      },
      "run-dec-07": {
        count: 0,
        center: { x: -58, y: -22 },
        spread: { rx: 7, ry: 5.5 },
      },
    },
    traces: [
      {
        traceId: "tr_8822cold",
        timestamp: "Dec 4 · 08:12",
        summary:
          "EU region worker took 13.4s cold start before streaming first token.",
      },
    ],
  },
  {
    id: "empty-citation-links",
    name: "Unresolved documentation anchor links",
    description:
      "Inline doc citations link to renamed section hashes that land at the top of the page.",
    colorRank: 4,
    firstSeenRunId: "run-nov-23",
    byRun: {
      "run-nov-23": {
        count: 88,
        center: { x: -12, y: -4 },
        spread: { rx: 10, ry: 7 },
      },
      "run-nov-26": {
        count: 82,
        center: { x: -12, y: -4 },
        spread: { rx: 9.5, ry: 7 },
      },
      "run-nov-30": {
        count: 78,
        center: { x: -12, y: -4 },
        spread: { rx: 9.5, ry: 6.5 },
      },
      "run-dec-02": {
        count: 72,
        center: { x: -12, y: -4 },
        spread: { rx: 9, ry: 6.5 },
      },
      "run-dec-04": {
        count: 68,
        center: { x: -12, y: -4 },
        spread: { rx: 9, ry: 6.5 },
      },
      "run-dec-06": {
        count: 66,
        center: { x: -12, y: -4 },
        spread: { rx: 8.5, ry: 6 },
      },
      "run-dec-06-online": {
        count: 65,
        center: { x: -12, y: -4 },
        spread: { rx: 8.5, ry: 6 },
      },
      "run-dec-07": {
        count: 64,
        center: { x: -12, y: -4 },
        spread: { rx: 8.5, ry: 6 },
      },
    },
    traces: [
      {
        traceId: "tr_5566eeff",
        timestamp: "Dec 7 · 03:40",
        summary:
          "Answer links to `#python-sdk-v2` anchor that no longer matches a heading.",
      },
    ],
  },
] as const;

export function getVisibleRuns(includeOnline: boolean): ClusteringRun[] {
  return includeOnline
    ? [...CLUSTERING_RUNS]
    : CLUSTERING_RUNS.filter((run) => run.kind === "nightly");
}

export function resolveBaselineRun(
  activeRun: ClusteringRun,
  preset: ComparePreset,
  customDate: string,
  allRuns: readonly ClusteringRun[],
): ClusteringRun | null {
  const activeTime = Date.parse(activeRun.timestampIso);
  const earlierRuns = allRuns.filter(
    (run) => Date.parse(run.timestampIso) < activeTime,
  );
  if (earlierRuns.length === 0) return null;

  let targetDaysAgo = 7;
  if (preset === "1d") targetDaysAgo = 1;
  else if (preset === "7d") targetDaysAgo = 7;
  else if (preset === "14d") targetDaysAgo = 14;

  const targetTime =
    preset === "custom" && customDate
      ? Date.parse(`${customDate}T04:00:00+01:00`)
      : activeTime - targetDaysAgo * 86_400_000;

  const candidates =
    preset === "custom"
      ? earlierRuns
      : earlierRuns.filter((run) => run.kind === "nightly");
  const pool = candidates.length > 0 ? candidates : earlierRuns;

  let best = pool[0]!;
  let bestDiff = Math.abs(Date.parse(best.timestampIso) - targetTime);
  for (const run of pool) {
    const diff = Math.abs(Date.parse(run.timestampIso) - targetTime);
    if (diff < bestDiff) {
      best = run;
      bestDiff = diff;
    }
  }
  return best;
}

export function evaluateTopicsForRun(
  activeRun: ClusteringRun,
  baselineRun: ClusteringRun | null,
  runsForSparkline: readonly ClusteringRun[],
  showUnassigned: boolean,
): {
  activeTopics: EvaluatedTopic[];
  disappearedTopics: DisappearedTopicEntry[];
  totalCount: number;
} {
  let assignedTotal = 0;
  for (const topic of TIME_SERIES_TOPICS) {
    assignedTotal += topic.byRun[activeRun.id]?.count ?? 0;
  }
  const totalCount =
    assignedTotal + (showUnassigned ? activeRun.unassignedCount : 0);

  let baselineTotalCount: number | null = null;
  if (baselineRun) {
    let baseAssigned = 0;
    for (const topic of TIME_SERIES_TOPICS) {
      baseAssigned += topic.byRun[baselineRun.id]?.count ?? 0;
    }
    baselineTotalCount =
      baseAssigned + (showUnassigned ? baselineRun.unassignedCount : 0);
  }

  const activeTopics: EvaluatedTopic[] = [];
  const disappearedTopics: DisappearedTopicEntry[] = [];
  const activeVisibleIdx = runsForSparkline.findIndex(
    (r) => r.id === activeRun.id,
  );

  for (const topic of TIME_SERIES_TOPICS) {
    const point = topic.byRun[activeRun.id];
    const count = point?.count ?? 0;
    const baselineCount = baselineRun
      ? (topic.byRun[baselineRun.id]?.count ?? 0)
      : null;

    if (count === 0) {
      if (baselineCount !== null && baselineCount > 0) {
        let lastSeenIdx = -1;
        const limitIdx =
          activeVisibleIdx >= 0
            ? activeVisibleIdx
            : runsForSparkline.length - 1;
        for (let i = 0; i <= limitIdx; i++) {
          const r = runsForSparkline[i]!;
          if ((topic.byRun[r.id]?.count ?? 0) > 0) {
            lastSeenIdx = i;
          }
        }
        const lastSeenRun =
          lastSeenIdx >= 0 ? runsForSparkline[lastSeenIdx]! : baselineRun!;
        const disappearedRun =
          lastSeenIdx >= 0 && lastSeenIdx + 1 < runsForSparkline.length
            ? runsForSparkline[lastSeenIdx + 1]!
            : activeRun;

        disappearedTopics.push({
          topic,
          baselineCount,
          lastSeenRunId: lastSeenRun.id,
          lastSeenLabel: lastSeenRun.fullLabel,
          disappearedAtLabel: disappearedRun.fullLabel,
          reasonHint:
            topic.id === "tool-timeout-rate-limit"
              ? "Split into Provider 429 + MCP read timeout"
              : undefined,
        });
      }
      continue;
    }

    const share = totalCount > 0 ? count / totalCount : 0;
    const baselineShare =
      baselineCount !== null && baselineTotalCount && baselineTotalCount > 0
        ? baselineCount / baselineTotalCount
        : null;

    let deltaCount: number | null = null;
    let deltaPct: number | null = null;
    let status: EvaluatedTopic["status"] = "none";
    let deltaLabel: string | null = null;

    if (baselineCount !== null) {
      deltaCount = count - baselineCount;
      if (point?.continuity === "split" && baselineCount === 0) {
        status = "split";
        deltaLabel = "Split";
      } else if (baselineCount === 0) {
        status = "new";
        deltaLabel = "New";
      } else {
        deltaPct = Math.round(((count - baselineCount) / baselineCount) * 100);
        const sign = deltaPct > 0 ? "+" : "";
        deltaLabel = `${sign}${deltaPct}%`;
        if (deltaPct >= 20) status = "growing";
        else if (deltaPct <= -20) status = "shrinking";
        else status = "steady";
      }
    }

    const sparkline = runsForSparkline.map((run) => ({
      runId: run.id,
      shortLabel: run.shortLabel,
      count: topic.byRun[run.id]?.count ?? 0,
    }));

    activeTopics.push({
      topic,
      count,
      share,
      center: point!.center,
      spread: point!.spread,
      baselineCount,
      baselineShare,
      deltaCount,
      deltaPct,
      status,
      deltaLabel,
      splitFromName: point?.splitFromName,
      sparkline,
    });
  }

  return { activeTopics, disappearedTopics, totalCount };
}

export function sortEvaluatedTopics(
  topics: readonly EvaluatedTopic[],
  sortBy: TopicSortKey,
): EvaluatedTopic[] {
  const copy = [...topics];
  if (sortBy === "volume") {
    return copy.sort((a, b) => b.count - a.count);
  }
  if (sortBy === "new_first") {
    return copy.sort((a, b) => {
      const rankA = newRank(a.status);
      const rankB = newRank(b.status);
      if (rankA !== rankB) return rankA - rankB;
      return b.count - a.count;
    });
  }
  if (sortBy === "growth_desc") {
    return copy.sort((a, b) => growthScore(b) - growthScore(a));
  }
  return copy.sort((a, b) => shrinkScore(a) - shrinkScore(b));
}

export function matchesGrowthFilter(
  entry: EvaluatedTopic,
  filter: GrowthFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "new")
    return entry.status === "new" || entry.status === "split";
  if (filter === "growing") return entry.status === "growing";
  return entry.status === "shrinking";
}

function newRank(status: EvaluatedTopic["status"]): number {
  if (status === "new") return 0;
  if (status === "split") return 1;
  if (status === "growing") return 2;
  return 3;
}

function growthScore(entry: EvaluatedTopic): number {
  if (entry.status === "new") return 10_000 + entry.count;
  if (entry.status === "split") return 5_000 + entry.count;
  return entry.deltaPct ?? -999;
}

function shrinkScore(entry: EvaluatedTopic): number {
  if (entry.deltaPct !== null) return entry.deltaPct;
  return 10_000;
}

export function generateRunScatterDots(
  activeTopics: readonly EvaluatedTopic[],
  unassignedCount: number,
  showUnassigned: boolean,
) {
  const dots: {
    id: string;
    topicId: string | null;
    x: number;
    y: number;
    colorRank: number;
  }[] = [];

  for (const entry of activeTopics) {
    const visualCount = Math.min(
      44,
      Math.max(10, Math.round(entry.count / 3.6)),
    );
    for (let i = 0; i < visualCount; i++) {
      const angle = i * 2.399963229728653 + entry.topic.colorRank * 0.7;
      const radial = Math.sqrt((i + 0.5) / visualCount);
      const jitterX = Math.sin(i * 12.9898 + entry.topic.colorRank) * 1.1;
      const jitterY = Math.cos(i * 78.233 + entry.topic.colorRank) * 0.9;
      dots.push({
        id: `${entry.topic.id}-${i}`,
        topicId: entry.topic.id,
        x:
          entry.center.x + Math.cos(angle) * radial * entry.spread.rx + jitterX,
        y:
          entry.center.y + Math.sin(angle) * radial * entry.spread.ry + jitterY,
        colorRank: entry.topic.colorRank,
      });
    }
  }

  if (showUnassigned && unassignedCount > 0) {
    for (let i = 0; i < 18; i++) {
      const angle = i * 2.399963229728653 + 1.1;
      dots.push({
        id: `unassigned-${i}`,
        topicId: null,
        x: Math.cos(angle) * (44 + (i % 4) * 5),
        y: Math.sin(angle) * (30 + (i % 3) * 5),
        colorRank: -1,
      });
    }
  }

  return dots;
}
