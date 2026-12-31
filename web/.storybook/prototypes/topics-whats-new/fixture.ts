export type UxVersion =
  | "v1-diff-overlay"
  | "v2-briefing-rail"
  | "v3-structural-diff"
  | "v4-recommended";

export type BaselineKey = "yesterday" | "week";
export type ViewMode = "treemap" | "scatter";
export type FacetKey = "issues" | "intent";
type ContinuityStatus = "new" | "continued" | "split" | "merged";
export type ChangeCategory =
  | "new"
  | "surging"
  | "split"
  | "merged"
  | "cooling"
  | "steady";

export type ChangeFilter =
  | "all"
  | "new"
  | "surging"
  | "split"
  | "merged"
  | "dropped";

type SampleTrace = {
  traceId: string;
  timestamp: string;
  summary: string;
  isNewSinceYesterday: boolean;
  environment: string;
  latencyMs: number;
};

export type PrototypeTopic = {
  id: string;
  name: string;
  description: string;
  colorRank: number;
  todayCount: number;
  yesterdayCount: number;
  weekAgoCount: number;
  continuity: ContinuityStatus;
  predecessorIds?: string[];
  predecessorNames?: string[];
  predecessorTotalCount?: number;
  sharedAnchorCount?: number;
  overlapPct?: number;
  centroidDistance?: number;
  summaryLine: string;
  weekSummaryLine?: string;
  center: { x: number; y: number };
  spread: { rx: number; ry: number };
  yesterdayCenter?: { x: number; y: number };
  yesterdaySpread?: { rx: number; ry: number };
  sampleTraces: SampleTrace[];
  haloAnswer: string;
};

export type DroppedTopic = {
  id: string;
  name: string;
  description: string;
  yesterdayCount: number;
  weekAgoCount: number;
  lastSeenLabel: string;
  reason: string;
  yesterdayCenter: { x: number; y: number };
  yesterdaySpread: { rx: number; ry: number };
  sampleTraces: SampleTrace[];
};

export type PrototypeFacet = {
  key: FacetKey;
  name: string;
  unassignedToday: number;
  unassignedYesterday: number;
  unassignedWeekAgo: number;
  topics: PrototypeTopic[];
  dropped: DroppedTopic[];
};

export type ScatterDot = {
  traceId: string;
  topicId: string | null;
  topicName: string;
  summary: string;
  x: number;
  y: number;
  colorRank: number;
  isNewSinceYesterday: boolean;
};

export type TopicDeltaMetrics = {
  baselineCount: number;
  deltaCount: number;
  deltaPct: number | null;
  todayShare: number;
  baselineShare: number;
  sharePpDelta: number;
  category: ChangeCategory;
  deltaLabel: string;
};

export const UX_VERSIONS: readonly {
  id: UxVersion;
  shortLabel: string;
  title: string;
  tagline: string;
}[] = [
  {
    id: "v1-diff-overlay",
    shortLabel: "V1 · Diff overlay",
    title: "Diff overlay (dim steady, pop new)",
    tagline:
      "Compare mode on by default: steady clusters recede to neutral while new, surging, and split topics pop directly on the map.",
  },
  {
    id: "v2-briefing-rail",
    shortLabel: "V2 · Briefing rail",
    title: "Morning briefing rail + clean map",
    tagline:
      "Keeps standard Topics colors uncluttered and pairs the map with a ranked triage rail that spotlights clusters on hover.",
  },
  {
    id: "v3-structural-diff",
    shortLabel: "V3 · Structural diff",
    title: "Change-grouped treemap + ghost scatter",
    tagline:
      "Reorganizes Treemap into Changed vs. Steady bands with a Dropped footer, and adds Yesterday ghost hulls + lineage vectors to Scatter.",
  },
  {
    id: "v4-recommended",
    shortLabel: "V4 · Recommended",
    title: "Compact ribbon + soft diff lens",
    tagline:
      "One-line daily delta ribbon above the map, opt-in soft diff lens, slide-over morning brief, and Halo change explanation.",
  },
] as const;

export const BASELINE_META: Record<
  BaselineKey,
  {
    label: string;
    shortLabel: string;
    runWindowLabel: string;
    comparisonLabel: string;
  }
> = {
  yesterday: {
    label: "vs. yesterday",
    shortLabel: "yesterday",
    runWindowLabel: "Today 04:00 CET vs. Yesterday 04:00 CET",
    comparisonLabel: "Since yesterday",
  },
  week: {
    label: "vs. 7 days ago",
    shortLabel: "7d ago",
    runWindowLabel: "Today 04:00 CET vs. Nov 30 04:00 CET",
    comparisonLabel: "Since 7d ago",
  },
};

const ISSUES_TOPICS: PrototypeTopic[] = [
  {
    id: "oauth-sso-loop",
    name: "OAuth callback loop after SSO redirect",
    description:
      "Users returning from Okta SAML/OIDC sign-in get redirected back to /login in a tight loop when SameSite session cookies fail on Safari.",
    colorRank: 0,
    todayCount: 94,
    yesterdayCount: 0,
    weekAgoCount: 0,
    continuity: "new",
    summaryLine:
      "Brand new cluster appearing at 01:12 CET after v4.93 deploy — concentrated on Safari + Okta SSO workspaces.",
    center: { x: -46, y: 24 },
    spread: { rx: 10, ry: 7.5 },
    sampleTraces: [
      {
        traceId: "tr_9f4a21c8",
        timestamp: "06:42 CET",
        summary:
          "Assistant guides user through Okta SSO login; callback hits /api/auth/callback three times and drops session state on Safari 18.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1420,
      },
      {
        traceId: "tr_8b19e04f",
        timestamp: "05:51 CET",
        summary:
          "Enterprise workspace admin reports infinite redirect between /login and IdP after org SSO enforcement enabled.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1180,
      },
      {
        traceId: "tr_7c02ab91",
        timestamp: "03:18 CET",
        summary:
          "Auth diagnostic tool confirms PKCE state cookie missing on cross-site redirect; user stuck outside project.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 960,
      },
      {
        traceId: "tr_6e31d402",
        timestamp: "01:24 CET",
        summary:
          "First cluster spike after deploy: repeated OAuth callback 302 loop with empty CSRF nonce.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1310,
      },
    ],
    haloAnswer:
      "94 traces formed a new cluster starting at 01:12 CET (0 occurrences in yesterday's 04:00 CET run). 81% carry `browser=Safari` and hit `/api/auth/callback/okta` within 15 minutes of release `v4.93.2`. Top correlated error tag: `OAUTH_STATE_MISMATCH`.",
  },
  {
    id: "json-schema-truncation",
    name: "JSON schema truncation on tool retry",
    description:
      "Structured output tool calls truncate mid-object during automatic retry loops, leaving unclosed braces and triggering parser failures.",
    colorRank: 4,
    todayCount: 48,
    yesterdayCount: 0,
    weekAgoCount: 0,
    continuity: "new",
    summaryLine:
      "New cluster since yesterday — appears when structured tool retries exceed 4,096 output tokens on long diff payloads.",
    center: { x: 46, y: 26 },
    spread: { rx: 9, ry: 7 },
    sampleTraces: [
      {
        traceId: "tr_5a88c19e",
        timestamp: "06:19 CET",
        summary:
          "Code-review agent retries `emit_patch_plan` twice; JSON response cuts off mid-array at 4,096 tokens.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 8420,
      },
      {
        traceId: "tr_4d71f32a",
        timestamp: "04:40 CET",
        summary:
          "Structured extraction tool fails Zod parse after retry appends full conversation context into output field.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 6910,
      },
      {
        traceId: "tr_3f29a84b",
        timestamp: "02:55 CET",
        summary:
          "Tool retry hits `finish_reason=length` and returns partial JSON object without fallback message.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 7340,
      },
    ],
    haloAnswer:
      "48 traces crossed the cluster threshold overnight (yesterday had 3 unclustered outliers). All 48 share `finish_reason=length` on the second tool retry after the schema prompt expanded yesterday afternoon.",
  },
  {
    id: "stale-rag-kb",
    name: "Stale pricing quoted from archived docs",
    description:
      "Support assistant retrieves pre-November pricing pages and quotes deprecated seat tiers instead of current usage-based plans.",
    colorRank: 1,
    todayCount: 188,
    yesterdayCount: 76,
    weekAgoCount: 68,
    continuity: "continued",
    sharedAnchorCount: 68,
    overlapPct: 89,
    centroidDistance: 0.08,
    summaryLine:
      "Surged +147% (+112 traces) after enterprise pricing FAQ re-indexing left legacy chunks ranked above current docs.",
    weekSummaryLine:
      "Up +176% over 7 days; growth accelerated sharply in the last 24h after doc re-indexing.",
    center: { x: -48, y: -6 },
    spread: { rx: 14, ry: 11 },
    yesterdayCenter: { x: -46, y: -8 },
    yesterdaySpread: { rx: 10, ry: 8 },
    sampleTraces: [
      {
        traceId: "tr_2c91b74e",
        timestamp: "06:51 CET",
        summary:
          "Quotes legacy $49/seat Enterprise tier from archived `/docs/pricing-2025` chunk instead of current usage pricing.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 2180,
      },
      {
        traceId: "tr_1e62d88a",
        timestamp: "06:04 CET",
        summary:
          "Tells customer Pro plan includes unlimited retention, contradicting updated billing calculator.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1940,
      },
      {
        traceId: "tr_0a44e19c",
        timestamp: "Yesterday",
        summary:
          "Retriever scores deprecated pricing FAQ at 0.91 cosine similarity above current pricing table.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 2050,
      },
    ],
    haloAnswer:
      "Continued topic (`89%` anchor overlap, centroid drift `0.08`) that jumped from 76 to 188 traces (+147%, +7.5pp share). 84% of the new traces cite document ID `kb_pricing_legacy_v2`, which re-entered the vector index at 18:30 CET yesterday.",
  },
  {
    id: "sql-timeout-large-org",
    name: "Analytics query timeout on wide date range",
    description:
      "Natural-language-to-SQL agent generates unscoped 90-day scans that hit the 30s ClickHouse timeout on high-volume projects.",
    colorRank: 2,
    todayCount: 124,
    yesterdayCount: 75,
    weekAgoCount: 64,
    continuity: "continued",
    sharedAnchorCount: 64,
    overlapPct: 86,
    centroidDistance: 0.11,
    summaryLine:
      "Up +65% (+49 traces) as Monday morning weekly-review queries scan 90-day windows without partition pruning.",
    center: { x: 42, y: 10 },
    spread: { rx: 12, ry: 9 },
    yesterdayCenter: { x: 40, y: 9 },
    yesterdaySpread: { rx: 9, ry: 7 },
    sampleTraces: [
      {
        traceId: "tr_91d3f20c",
        timestamp: "06:33 CET",
        summary:
          "Generated ClickHouse query omits `start_time` partition filter on 90-day cost breakdown and times out at 30.0s.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 30120,
      },
      {
        traceId: "tr_82a7c11b",
        timestamp: "05:47 CET",
        summary:
          "Weekly KPI report prompt triggers full-table scan across 48M observations; agent retries identical SQL once.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 30080,
      },
      {
        traceId: "tr_73b9e44d",
        timestamp: "Yesterday",
        summary:
          "Dashboard NL query exceeds memory cap on cross-project aggregation without date bound.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 29890,
      },
    ],
    haloAnswer:
      "Continued topic (`86%` overlap) up from 75 to 124 traces (+65%). Most of the delta comes from 3 enterprise orgs running Monday morning 90-day lookbacks where the SQL generator dropped the `timestamp >= now() - INTERVAL 7 DAY` guard.",
  },
  {
    id: "bedrock-429-throttle",
    name: "Bedrock 429 throttling on bursts",
    description:
      "AWS Bedrock InvokeModel requests return ThrottlingException during batch evaluation spikes with no exponential jitter.",
    colorRank: 3,
    todayCount: 106,
    yesterdayCount: 164,
    weekAgoCount: 148,
    continuity: "split",
    predecessorIds: ["tool-timeout-rate-limit"],
    predecessorNames: ["Tool timeout & rate limit"],
    predecessorTotalCount: 164,
    sharedAnchorCount: 41,
    overlapPct: 61,
    centroidDistance: 0.19,
    summaryLine:
      'Split out of "Tool timeout & rate limit" (164 yesterday) into distinct Bedrock 429 bursts (106) and MCP read timeouts (78).',
    center: { x: -24, y: 28 },
    spread: { rx: 11, ry: 8 },
    yesterdayCenter: { x: -8, y: 20 },
    yesterdaySpread: { rx: 14, ry: 10 },
    sampleTraces: [
      {
        traceId: "tr_64e1a80f",
        timestamp: "06:28 CET",
        summary:
          "Bedrock us-east-1 returns `ThrottlingException (429)` on 6 concurrent evaluator calls; fallback region not configured.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 4120,
      },
      {
        traceId: "tr_55c0d92a",
        timestamp: "05:14 CET",
        summary:
          "Burst eval job exhausts Claude Sonnet TPM quota and fails after 2 immediate retries.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 3890,
      },
      {
        traceId: "tr_46b2e71c",
        timestamp: "Yesterday",
        summary:
          "Previously grouped under Tool timeout & rate limit: Bedrock 429 burst during nightly run.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 4010,
      },
    ],
    haloAnswer:
      'Yesterday\'s single cluster "Tool timeout & rate limit" (164 traces) split cleanly into two sibling topics totaling 184 traces (+12% combined): Bedrock 429 throttling (106 traces, 41 shared anchors) and MCP server read timeout (78 traces, 29 shared anchors).',
  },
  {
    id: "mcp-read-timeout",
    name: "MCP server read timeout",
    description:
      "External MCP tool servers hang beyond 15s on SSE/streamable HTTP reads, leaving coding agent turns stalled.",
    colorRank: 5,
    todayCount: 78,
    yesterdayCount: 164,
    weekAgoCount: 148,
    continuity: "split",
    predecessorIds: ["tool-timeout-rate-limit"],
    predecessorNames: ["Tool timeout & rate limit"],
    predecessorTotalCount: 164,
    sharedAnchorCount: 29,
    overlapPct: 44,
    centroidDistance: 0.22,
    summaryLine:
      'Second half of the "Tool timeout & rate limit" split — isolates hanging remote MCP server reads (78 traces).',
    center: { x: 10, y: 31 },
    spread: { rx: 10, ry: 8 },
    yesterdayCenter: { x: -8, y: 20 },
    yesterdaySpread: { rx: 14, ry: 10 },
    sampleTraces: [
      {
        traceId: "tr_37a9b18d",
        timestamp: "06:15 CET",
        summary:
          "Remote Linear MCP tool call stalls 15s waiting for streamable HTTP response before aborting.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 15040,
      },
      {
        traceId: "tr_28f4c63e",
        timestamp: "04:52 CET",
        summary:
          "MCP Jira connector read timeout leaves assistant replying with incomplete issue list.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 15110,
      },
      {
        traceId: "tr_19d8e52a",
        timestamp: "Yesterday",
        summary:
          "Previously grouped under Tool timeout & rate limit: SSE stream read timeout on custom MCP host.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 15020,
      },
    ],
    haloAnswer:
      'Split from "Tool timeout & rate limit" (164 yesterday -> 78 here + 106 in Bedrock 429). Isolating this branch reveals 71% of timeouts target two customer-hosted MCP SSE endpoints.',
  },
  {
    id: "missing-handoff-escalation",
    name: "Missing human escalation on refund disputes",
    description:
      "Support bot promises to hand off disputed invoices or refunds to a billing specialist without invoking the ticket escalation tool.",
    colorRank: 6,
    todayCount: 92,
    yesterdayCount: 96,
    weekAgoCount: 104,
    continuity: "merged",
    predecessorIds: ["refund-ticket-not-created", "human-handoff-ignored"],
    predecessorNames: ["Refund ticket not created", "Human handoff ignored"],
    predecessorTotalCount: 96,
    sharedAnchorCount: 64,
    overlapPct: 79,
    centroidDistance: 0.14,
    summaryLine:
      'Merged from 2 closely related clusters ("Refund ticket not created" 52 + "Human handoff ignored" 44); net volume steady (-4%).',
    center: { x: 48, y: -18 },
    spread: { rx: 11, ry: 8 },
    yesterdayCenter: { x: 43, y: -24 },
    yesterdaySpread: { rx: 12, ry: 9 },
    sampleTraces: [
      {
        traceId: "tr_a1b2c3d4",
        timestamp: "05:39 CET",
        summary:
          "Assistant tells user a billing specialist will email within 2h, but `create_support_ticket` is never called.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1840,
      },
      {
        traceId: "tr_b2c3d4e5",
        timestamp: "Yesterday",
        summary:
          "Customer asks for a human agent twice during refund dispute; bot repeats policy instead of escalating.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 1620,
      },
    ],
    haloAnswer:
      'Structural merge rather than a volume change: yesterday\'s "Refund ticket not created" (52) and "Human handoff ignored" (44) converged into one 92-trace cluster (-4% combined, 64 shared anchors).',
  },
  {
    id: "legacy-webhook-retry",
    name: "Duplicate webhook delivery retries",
    description:
      "Outbound alert webhooks fire duplicate payloads when downstream endpoints respond slowly.",
    colorRank: 7,
    todayCount: 34,
    yesterdayCount: 72,
    weekAgoCount: 98,
    continuity: "continued",
    sharedAnchorCount: 28,
    overlapPct: 84,
    centroidDistance: 0.09,
    summaryLine:
      "Cooling sharply (-53%, -38 traces) after idempotency key header shipped yesterday afternoon.",
    center: { x: 18, y: -34 },
    spread: { rx: 8, ry: 6 },
    yesterdayCenter: { x: 19, y: -33 },
    yesterdaySpread: { rx: 11, ry: 8 },
    sampleTraces: [
      {
        traceId: "tr_c3d4e5f6",
        timestamp: "04:12 CET",
        summary:
          "Legacy v1 webhook consumer without idempotency header receives duplicate Slack alert.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 5210,
      },
      {
        traceId: "tr_d4e5f6a7",
        timestamp: "Yesterday",
        summary:
          "Webhook delivery retries before receiver acknowledges 200 OK.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 5480,
      },
    ],
    haloAnswer:
      "Down -53% (72 -> 34 traces) since yesterday. Remaining 34 traces come solely from customers still pinned to the legacy v1 webhook receiver.",
  },
  {
    id: "missing-context-followups",
    name: "Missing conversation history on follow-up",
    description:
      "Multi-turn replies lose earlier constraints after context window compaction trims older user messages.",
    colorRank: 0,
    todayCount: 168,
    yesterdayCount: 164,
    weekAgoCount: 172,
    continuity: "continued",
    sharedAnchorCount: 141,
    overlapPct: 91,
    centroidDistance: 0.05,
    summaryLine: "Steady baseline cluster (+2% vs. yesterday).",
    center: { x: -16, y: -24 },
    spread: { rx: 13, ry: 10 },
    yesterdayCenter: { x: -16, y: -24 },
    yesterdaySpread: { rx: 13, ry: 10 },
    sampleTraces: [
      {
        traceId: "tr_e5f6a7b8",
        timestamp: "06:11 CET",
        summary:
          "Follow-up turn asks to switch language to Python; assistant forgets repository path mentioned in turn 1.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 2410,
      },
      {
        traceId: "tr_f6a7b8c9",
        timestamp: "Yesterday",
        summary: "Compacted thread drops earlier budget constraint on turn 9.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 2290,
      },
    ],
    haloAnswer:
      "Steady topic (168 vs. 164 yesterday, +2%, 91% anchor overlap). No significant shift in error signature or model mix.",
  },
  {
    id: "hallucinated-cli-flags",
    name: "Invented CLI flags in code suggestions",
    description:
      "Coding agent suggests non-existent CLI options for SDK setup and migration commands.",
    colorRank: 1,
    todayCount: 142,
    yesterdayCount: 139,
    weekAgoCount: 135,
    continuity: "continued",
    sharedAnchorCount: 121,
    overlapPct: 90,
    centroidDistance: 0.06,
    summaryLine: "Steady baseline cluster (+2% vs. yesterday).",
    center: { x: 14, y: -4 },
    spread: { rx: 12, ry: 9 },
    yesterdayCenter: { x: 14, y: -4 },
    yesterdaySpread: { rx: 12, ry: 9 },
    sampleTraces: [
      {
        traceId: "tr_1122aabb",
        timestamp: "05:58 CET",
        summary:
          "Suggests `pnpm prisma migrate --auto-seed` flag which fails with unknown option.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1890,
      },
      {
        traceId: "tr_2233bbcc",
        timestamp: "Yesterday",
        summary: "Invents `--sync-prompts` flag on CLI export command.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 1760,
      },
    ],
    haloAnswer:
      "Steady topic (142 vs. 139 yesterday, +2%). Distribution matches the 7-day rolling baseline.",
  },
  {
    id: "permission-denied-workspace",
    name: "Workspace RBAC permission errors",
    description:
      "Read-only members trigger write tool calls and receive generic permission errors without role guidance.",
    colorRank: 2,
    todayCount: 116,
    yesterdayCount: 120,
    weekAgoCount: 118,
    continuity: "continued",
    sharedAnchorCount: 99,
    overlapPct: 88,
    centroidDistance: 0.07,
    summaryLine: "Steady baseline cluster (-3% vs. yesterday).",
    center: { x: -46, y: -30 },
    spread: { rx: 11, ry: 8 },
    yesterdayCenter: { x: -45, y: -30 },
    yesterdaySpread: { rx: 11, ry: 8 },
    sampleTraces: [
      {
        traceId: "tr_3344ccdd",
        timestamp: "05:22 CET",
        summary:
          "Viewer-role user asks assistant to create a dataset item; tool returns 403 without suggesting Admin contact.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1120,
      },
    ],
    haloAnswer:
      "Steady topic (116 vs. 120 yesterday, -3%). No new endpoints or roles affected.",
  },
  {
    id: "markdown-table-clipping",
    name: "Truncated markdown tables in long replies",
    description:
      "Wide comparison tables clip columns or break markdown pipe alignment on narrow panes.",
    colorRank: 3,
    todayCount: 89,
    yesterdayCount: 86,
    weekAgoCount: 91,
    continuity: "continued",
    sharedAnchorCount: 74,
    overlapPct: 87,
    centroidDistance: 0.06,
    summaryLine: "Steady baseline cluster (+3% vs. yesterday).",
    center: { x: -12, y: -4 },
    spread: { rx: 10, ry: 7 },
    yesterdayCenter: { x: -12, y: -4 },
    yesterdaySpread: { rx: 10, ry: 7 },
    sampleTraces: [
      {
        traceId: "tr_4455ddee",
        timestamp: "04:49 CET",
        summary:
          "Model emits 11-column trace latency table that wraps into broken markdown cells.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 2630,
      },
    ],
    haloAnswer:
      "Steady topic (89 vs. 86 yesterday, +3%). Unchanged across the past week.",
  },
  {
    id: "empty-citation-links",
    name: "Unresolved documentation anchor links",
    description:
      "Inline doc citations link to renamed section hashes that land at the top of the page.",
    colorRank: 4,
    todayCount: 64,
    yesterdayCount: 66,
    weekAgoCount: 62,
    continuity: "continued",
    sharedAnchorCount: 54,
    overlapPct: 86,
    centroidDistance: 0.05,
    summaryLine: "Steady baseline cluster (-3% vs. yesterday).",
    center: { x: -18, y: -38 },
    spread: { rx: 9, ry: 6 },
    yesterdayCenter: { x: -18, y: -38 },
    yesterdaySpread: { rx: 9, ry: 6 },
    sampleTraces: [
      {
        traceId: "tr_5566eeff",
        timestamp: "03:40 CET",
        summary:
          "Answer links to `#python-sdk-v2` anchor that was renamed during docs restructure.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 1490,
      },
    ],
    haloAnswer:
      "Steady topic (64 vs. 66 yesterday, -3%). Stable anchor overlap (86%).",
  },
];

const ISSUES_DROPPED: DroppedTopic[] = [
  {
    id: "dropped-stripe-webhook-502",
    name: "Stripe webhook 502 handshake errors",
    description:
      "Billing sync failed with upstream 502 responses during yesterday's regional Stripe edge incident.",
    yesterdayCount: 62,
    weekAgoCount: 14,
    lastSeenLabel: "Yesterday 19:40 CET",
    reason:
      "Dropped from 62 traces to 0 today after Stripe edge recovery (below min cluster size).",
    yesterdayCenter: { x: 58, y: -34 },
    yesterdaySpread: { rx: 10, ry: 7 },
    sampleTraces: [
      {
        traceId: "tr_9911drop1",
        timestamp: "Yesterday 19:34 CET",
        summary:
          "Invoice status lookup returned HTTP 502 from Stripe billing webhook endpoint.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 8100,
      },
      {
        traceId: "tr_9911drop2",
        timestamp: "Yesterday 18:12 CET",
        summary:
          "Subscription upgrade confirmation stalled on 502 Bad Gateway from payment provider.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 7940,
      },
    ],
  },
  {
    id: "dropped-eu-coldstart",
    name: "EU worker cold-start latency spikes",
    description:
      "First-token latency exceeded 12s during early morning EU autoscaler scale-from-zero transitions.",
    yesterdayCount: 29,
    weekAgoCount: 38,
    lastSeenLabel: "Yesterday 11:05 CET",
    reason:
      "Resolved after min-replicas bump to 4 on eu-west-1; only 2 isolated traces remained today.",
    yesterdayCenter: { x: -62, y: -30 },
    yesterdaySpread: { rx: 8, ry: 6 },
    sampleTraces: [
      {
        traceId: "tr_8822drop1",
        timestamp: "Yesterday 10:58 CET",
        summary:
          "EU region inference worker took 13.4s cold start before streaming first token.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 13420,
      },
    ],
  },
];

const INTENT_TOPICS: PrototypeTopic[] = [
  {
    id: "intent-mcp-server-setup",
    name: "Configure custom MCP server auth",
    description:
      "Developers asking how to wire OAuth and scoped headers for private MCP servers in agent workflows.",
    colorRank: 0,
    todayCount: 112,
    yesterdayCount: 0,
    weekAgoCount: 0,
    continuity: "new",
    summaryLine:
      "Brand new topic since yesterday following the MCP OAuth guide release.",
    center: { x: -52, y: 30 },
    spread: { rx: 12, ry: 8 },
    sampleTraces: [
      {
        traceId: "tr_in_01",
        timestamp: "06:40 CET",
        summary:
          "User asks how to pass per-tenant OAuth tokens into a streamable HTTP MCP connector.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1750,
      },
      {
        traceId: "tr_in_02",
        timestamp: "05:18 CET",
        summary:
          "Developer asks why private MCP server returns 401 when invoked from background worker.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1620,
      },
    ],
    haloAnswer:
      "112 traces formed a new User Intent cluster overnight right after the MCP OAuth docs announcement went live.",
  },
  {
    id: "intent-cost-alert-budget",
    name: "Set per-tenant LLM cost budgets",
    description:
      "Teams configuring spend alerts, model routing fallbacks, and daily budget ceilings per customer.",
    colorRank: 1,
    todayCount: 164,
    yesterdayCount: 88,
    weekAgoCount: 72,
    continuity: "continued",
    sharedAnchorCount: 76,
    overlapPct: 87,
    centroidDistance: 0.09,
    summaryLine:
      "Surged +86% (+76 traces) on Monday morning cost-review traffic.",
    center: { x: 44, y: 26 },
    spread: { rx: 13, ry: 9 },
    yesterdayCenter: { x: 42, y: 24 },
    yesterdaySpread: { rx: 10, ry: 8 },
    sampleTraces: [
      {
        traceId: "tr_in_03",
        timestamp: "06:25 CET",
        summary:
          "User asks how to alert in Slack when a single tenant exceeds $250/day in token spend.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1520,
      },
    ],
    haloAnswer:
      "Up +86% (88 -> 164 traces) since yesterday, driven by Monday budget review sessions.",
  },
  {
    id: "intent-eval-judge-prompts",
    name: "LLM-as-a-judge rubric tuning",
    description:
      "Iterating on evaluator prompts, score calibration, and dataset run comparisons.",
    colorRank: 2,
    todayCount: 126,
    yesterdayCount: 198,
    weekAgoCount: 185,
    continuity: "split",
    predecessorIds: ["intent-eval-workflows"],
    predecessorNames: ["Evaluation & dataset workflows"],
    predecessorTotalCount: 198,
    sharedAnchorCount: 58,
    overlapPct: 59,
    centroidDistance: 0.18,
    summaryLine:
      'Split out of "Evaluation & dataset workflows" (198 yesterday) into Judge rubric tuning (126) and Dataset experiment diffs (94).',
    center: { x: -16, y: 28 },
    spread: { rx: 12, ry: 9 },
    yesterdayCenter: { x: 2, y: 22 },
    yesterdaySpread: { rx: 15, ry: 10 },
    sampleTraces: [
      {
        traceId: "tr_in_04",
        timestamp: "05:50 CET",
        summary:
          "User tunes hallucination judge prompt to stop penalizing concise yes/no answers.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 2110,
      },
    ],
    haloAnswer:
      'Split from "Evaluation & dataset workflows" (198 -> 126 judge tuning + 94 experiment diffs, +11% combined).',
  },
  {
    id: "intent-dataset-experiment-diff",
    name: "Compare dataset experiment runs",
    description:
      "Analyzing score regressions and latency changes between prompt versions across benchmark datasets.",
    colorRank: 3,
    todayCount: 94,
    yesterdayCount: 198,
    weekAgoCount: 185,
    continuity: "split",
    predecessorIds: ["intent-eval-workflows"],
    predecessorNames: ["Evaluation & dataset workflows"],
    predecessorTotalCount: 198,
    sharedAnchorCount: 42,
    overlapPct: 48,
    centroidDistance: 0.2,
    summaryLine:
      'Second half of the "Evaluation & dataset workflows" split — focused on side-by-side experiment diffs.',
    center: { x: 18, y: 26 },
    spread: { rx: 11, ry: 8 },
    yesterdayCenter: { x: 2, y: 22 },
    yesterdaySpread: { rx: 15, ry: 10 },
    sampleTraces: [
      {
        traceId: "tr_in_05",
        timestamp: "05:32 CET",
        summary:
          "Asks which dataset items regressed between prompt v14 and v15 on correctness score.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1890,
      },
    ],
    haloAnswer:
      'Split from "Evaluation & dataset workflows" with 42 shared anchors.',
  },
  {
    id: "intent-sdk-instrument",
    name: "Instrument Python & TS SDK tracing",
    description:
      "Getting started with OpenTelemetry exporters, decorator nesting, and trace flush behavior.",
    colorRank: 4,
    todayCount: 218,
    yesterdayCount: 214,
    weekAgoCount: 220,
    continuity: "continued",
    sharedAnchorCount: 189,
    overlapPct: 92,
    centroidDistance: 0.04,
    summaryLine: "Steady core intent (+2% vs. yesterday).",
    center: { x: -42, y: -18 },
    spread: { rx: 15, ry: 11 },
    yesterdayCenter: { x: -42, y: -18 },
    yesterdaySpread: { rx: 15, ry: 11 },
    sampleTraces: [
      {
        traceId: "tr_in_06",
        timestamp: "06:05 CET",
        summary:
          "Developer asks how to propagate trace context across async Celery tasks in Python.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1410,
      },
    ],
    haloAnswer: "Steady topic (218 vs. 214 yesterday, +2%).",
  },
  {
    id: "intent-prompt-versioning",
    name: "Prompt version rollout & labels",
    description:
      "Promoting prompt versions from staging to production labels and configuring SDK cache TTLs.",
    colorRank: 5,
    todayCount: 176,
    yesterdayCount: 180,
    weekAgoCount: 171,
    continuity: "continued",
    sharedAnchorCount: 155,
    overlapPct: 91,
    centroidDistance: 0.05,
    summaryLine: "Steady core intent (-2% vs. yesterday).",
    center: { x: 8, y: -12 },
    spread: { rx: 13, ry: 10 },
    yesterdayCenter: { x: 8, y: -12 },
    yesterdaySpread: { rx: 13, ry: 10 },
    sampleTraces: [
      {
        traceId: "tr_in_07",
        timestamp: "05:44 CET",
        summary:
          "User asks how to roll back the `production` label on a chat prompt without redeploying.",
        isNewSinceYesterday: true,
        environment: "production",
        latencyMs: 1290,
      },
    ],
    haloAnswer: "Steady topic (176 vs. 180 yesterday, -2%).",
  },
  {
    id: "intent-trace-filter-export",
    name: "Filter & export production traces",
    description:
      "Building filtered trace views, CSV exports, and API pagination queries for debugging.",
    colorRank: 6,
    todayCount: 148,
    yesterdayCount: 144,
    weekAgoCount: 152,
    continuity: "continued",
    sharedAnchorCount: 128,
    overlapPct: 90,
    centroidDistance: 0.05,
    summaryLine: "Steady core intent (+3% vs. yesterday).",
    center: { x: 46, y: -20 },
    spread: { rx: 12, ry: 9 },
    yesterdayCenter: { x: 46, y: -20 },
    yesterdaySpread: { rx: 12, ry: 9 },
    sampleTraces: [
      {
        traceId: "tr_in_08",
        timestamp: "04:55 CET",
        summary:
          "Asks how to filter traces by metadata key and export JSONL via the public API.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 1380,
      },
    ],
    haloAnswer: "Steady topic (148 vs. 144 yesterday, +3%).",
  },
  {
    id: "intent-selfhost-helm",
    name: "Self-hosted Helm & ClickHouse sizing",
    description:
      "Sizing ClickHouse storage, Redis memory, and Kubernetes worker replicas for self-hosted installs.",
    colorRank: 7,
    todayCount: 108,
    yesterdayCount: 112,
    weekAgoCount: 105,
    continuity: "continued",
    sharedAnchorCount: 95,
    overlapPct: 89,
    centroidDistance: 0.06,
    summaryLine: "Steady core intent (-4% vs. yesterday).",
    center: { x: -12, y: -32 },
    spread: { rx: 11, ry: 8 },
    yesterdayCenter: { x: -12, y: -32 },
    yesterdaySpread: { rx: 11, ry: 8 },
    sampleTraces: [
      {
        traceId: "tr_in_09",
        timestamp: "03:50 CET",
        summary:
          "Ops engineer asks for recommended ClickHouse disk IOPS for 2M spans/day on EKS.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 2040,
      },
    ],
    haloAnswer: "Steady topic (108 vs. 112 yesterday, -4%).",
  },
];

const INTENT_DROPPED: DroppedTopic[] = [
  {
    id: "dropped-v2-migration",
    name: "Legacy v2 to v3 migration checklist",
    description:
      "Questions about migrating from v2 PostgreSQL-only deployment to v3 ClickHouse.",
    yesterdayCount: 34,
    weekAgoCount: 61,
    lastSeenLabel: "Yesterday 16:20 CET",
    reason: "Fell below minimum cluster size (only 6 traces in latest window).",
    yesterdayCenter: { x: 56, y: -36 },
    yesterdaySpread: { rx: 9, ry: 6 },
    sampleTraces: [
      {
        traceId: "tr_in_drop1",
        timestamp: "Yesterday 16:15 CET",
        summary:
          "Customer asks whether v2 Docker Compose needs a manual ClickHouse backfill script.",
        isNewSinceYesterday: false,
        environment: "production",
        latencyMs: 1680,
      },
    ],
  },
];

export const PROTOTYPE_FACETS: Record<FacetKey, PrototypeFacet> = {
  issues: {
    key: "issues",
    name: "Issues",
    unassignedToday: 84,
    unassignedYesterday: 82,
    unassignedWeekAgo: 88,
    topics: ISSUES_TOPICS,
    dropped: ISSUES_DROPPED,
  },
  intent: {
    key: "intent",
    name: "User intent",
    unassignedToday: 62,
    unassignedYesterday: 65,
    unassignedWeekAgo: 60,
    topics: INTENT_TOPICS,
    dropped: INTENT_DROPPED,
  },
};

export function getFacetTotals(
  facet: PrototypeFacet,
  baseline: BaselineKey,
  showUnassigned: boolean,
) {
  const todayAssigned = facet.topics.reduce((sum, t) => sum + t.todayCount, 0);
  const todayTotal =
    todayAssigned + (showUnassigned ? facet.unassignedToday : 0);

  // Avoid double-counting split predecessors across sibling split clusters.
  const countedPredecessors = new Set<string>();
  let baselineAssigned = 0;
  for (const topic of facet.topics) {
    if (
      topic.continuity === "split" &&
      (topic.predecessorIds?.length ?? 0) > 0
    ) {
      const key = topic.predecessorIds!.join(",");
      if (!countedPredecessors.has(key)) {
        countedPredecessors.add(key);
        baselineAssigned +=
          baseline === "yesterday" ? topic.yesterdayCount : topic.weekAgoCount;
      }
    } else {
      baselineAssigned +=
        baseline === "yesterday" ? topic.yesterdayCount : topic.weekAgoCount;
    }
  }
  for (const dropped of facet.dropped) {
    baselineAssigned +=
      baseline === "yesterday" ? dropped.yesterdayCount : dropped.weekAgoCount;
  }
  const baselineUnassigned =
    baseline === "yesterday"
      ? facet.unassignedYesterday
      : facet.unassignedWeekAgo;
  const baselineTotal =
    baselineAssigned + (showUnassigned ? baselineUnassigned : 0);

  return { todayTotal, baselineTotal };
}

export function getTopicDelta(
  topic: PrototypeTopic,
  baseline: BaselineKey,
  todayTotal: number,
  baselineTotal: number,
): TopicDeltaMetrics {
  const baselineCount =
    baseline === "yesterday" ? topic.yesterdayCount : topic.weekAgoCount;
  const todayShare = todayTotal > 0 ? topic.todayCount / todayTotal : 0;
  const baselineShare = baselineTotal > 0 ? baselineCount / baselineTotal : 0;
  const sharePpDelta = (todayShare - baselineShare) * 100;

  if (topic.continuity === "new" || baselineCount === 0) {
    return {
      baselineCount: 0,
      deltaCount: topic.todayCount,
      deltaPct: null,
      todayShare,
      baselineShare: 0,
      sharePpDelta: todayShare * 100,
      category: "new",
      deltaLabel: "New",
    };
  }

  if (topic.continuity === "split") {
    return {
      baselineCount,
      deltaCount: topic.todayCount,
      deltaPct: null,
      todayShare,
      baselineShare,
      sharePpDelta,
      category: "split",
      deltaLabel: "Split",
    };
  }

  if (topic.continuity === "merged") {
    const deltaCount = topic.todayCount - baselineCount;
    const deltaPct = Math.round((deltaCount / baselineCount) * 100);
    return {
      baselineCount,
      deltaCount,
      deltaPct,
      todayShare,
      baselineShare,
      sharePpDelta,
      category: "merged",
      deltaLabel: "Merged",
    };
  }

  const deltaCount = topic.todayCount - baselineCount;
  const deltaPct = Math.round((deltaCount / baselineCount) * 100);

  let category: ChangeCategory = "steady";
  if (deltaPct >= 30) category = "surging";
  else if (deltaPct <= -25) category = "cooling";

  const sign = deltaPct > 0 ? "+" : "";
  return {
    baselineCount,
    deltaCount,
    deltaPct,
    todayShare,
    baselineShare,
    sharePpDelta,
    category,
    deltaLabel: `${sign}${deltaPct}%`,
  };
}

export function isChangedCategory(category: ChangeCategory): boolean {
  return category !== "steady";
}

export function getChangeSummaryCounts(
  facet: PrototypeFacet,
  baseline: BaselineKey,
  showUnassigned: boolean,
) {
  const { todayTotal, baselineTotal } = getFacetTotals(
    facet,
    baseline,
    showUnassigned,
  );
  let newCount = 0;
  let surgingCount = 0;
  let splitCount = 0;
  let mergedCount = 0;
  let coolingCount = 0;
  let steadyCount = 0;

  for (const topic of facet.topics) {
    const { category } = getTopicDelta(
      topic,
      baseline,
      todayTotal,
      baselineTotal,
    );
    if (category === "new") newCount++;
    else if (category === "surging") surgingCount++;
    else if (category === "split") splitCount++;
    else if (category === "merged") mergedCount++;
    else if (category === "cooling") coolingCount++;
    else steadyCount++;
  }

  return {
    newCount,
    surgingCount,
    splitCount,
    mergedCount,
    coolingCount,
    steadyCount,
    droppedCount: facet.dropped.length,
  };
}

/** Deterministic golden-angle dot cloud per topic so Scatter looks organic and reproducible. */
export function generateScatterDots(
  facet: PrototypeFacet,
  showUnassigned: boolean,
): ScatterDot[] {
  const dots: ScatterDot[] = [];
  for (const topic of facet.topics) {
    const visualCount = Math.min(
      48,
      Math.max(14, Math.round(topic.todayCount / 3.4)),
    );
    for (let i = 0; i < visualCount; i++) {
      const angle = i * 2.399963229728653 + topic.colorRank * 0.7;
      const radial = Math.sqrt((i + 0.5) / visualCount);
      const jitterX = Math.sin(i * 12.9898 + topic.colorRank) * 1.1;
      const jitterY = Math.cos(i * 78.233 + topic.colorRank) * 0.9;
      const sample = topic.sampleTraces[i % topic.sampleTraces.length]!;
      dots.push({
        traceId: `${topic.id}-pt-${i + 1}`,
        topicId: topic.id,
        topicName: topic.name,
        summary: sample.summary,
        x:
          topic.center.x + Math.cos(angle) * radial * topic.spread.rx + jitterX,
        y:
          topic.center.y + Math.sin(angle) * radial * topic.spread.ry + jitterY,
        colorRank: topic.colorRank,
        isNewSinceYesterday: topic.continuity === "new" ? true : i % 3 === 0,
      });
    }
  }

  if (showUnassigned) {
    for (let i = 0; i < 22; i++) {
      const angle = i * 2.399963229728653 + 1.1;
      const x = Math.cos(angle) * (42 + (i % 5) * 6);
      const y = Math.sin(angle) * (32 + (i % 4) * 5);
      dots.push({
        traceId: `${facet.key}-unassigned-${i + 1}`,
        topicId: null,
        topicName: "Unassigned",
        summary:
          "One-off request that did not match a recurring topic cluster in this window.",
        x,
        y,
        colorRank: -1,
        isNewSinceYesterday: i % 4 === 0,
      });
    }
  }
  return dots;
}

export function formatTopicSummaryForBaseline(
  topic: PrototypeTopic,
  delta: TopicDeltaMetrics,
  baseline: BaselineKey,
): string {
  if (baseline === "yesterday") {
    return topic.summaryLine;
  }
  if (topic.weekSummaryLine) {
    return topic.weekSummaryLine;
  }
  if (delta.category === "new") {
    return `New cluster since 7d ago with ${topic.todayCount.toLocaleString()} traces today.`;
  }
  if (delta.category === "split" && topic.predecessorNames?.[0]) {
    return `Split from "${topic.predecessorNames[0]}" (combined parent had ${topic.weekAgoCount.toLocaleString()} traces 7d ago; this child holds ${topic.todayCount.toLocaleString()} today).`;
  }
  if (delta.category === "merged" && topic.predecessorNames) {
    return `Merged from ${topic.predecessorNames.join(" + ")} (${topic.weekAgoCount.toLocaleString()} combined traces 7d ago → ${topic.todayCount.toLocaleString()} today).`;
  }
  return `${delta.baselineCount.toLocaleString()} traces 7d ago → ${topic.todayCount.toLocaleString()} today (${delta.deltaLabel}).`;
}

export function formatHaloAnswerForBaseline(
  topic: PrototypeTopic,
  delta: TopicDeltaMetrics,
  baseline: BaselineKey,
): string {
  if (baseline === "yesterday") {
    return topic.haloAnswer;
  }
  if (delta.category === "split") {
    return `7-day baseline (split child · ${topic.todayCount.toLocaleString()} traces today): ${formatTopicSummaryForBaseline(topic, delta, baseline)}`;
  }
  return `7-day baseline (${delta.baselineCount.toLocaleString()} → ${topic.todayCount.toLocaleString()} traces, ${delta.deltaLabel}): ${formatTopicSummaryForBaseline(topic, delta, baseline)}`;
}

export function getPredecessorGhosts(
  facet: PrototypeFacet,
  baseline: BaselineKey,
) {
  const seen = new Map<
    string,
    {
      id: string;
      name: string;
      count: number;
      center: { x: number; y: number };
      spread: { rx: number; ry: number };
      childIds: string[];
      kind: "split" | "merged";
    }
  >();

  for (const topic of facet.topics) {
    if (
      (topic.continuity === "split" || topic.continuity === "merged") &&
      (topic.predecessorIds?.length ?? 0) > 0 &&
      topic.yesterdayCenter &&
      topic.yesterdaySpread
    ) {
      const key = topic.predecessorIds!.join("+");
      const existing = seen.get(key);
      if (existing) {
        existing.childIds.push(topic.id);
      } else {
        const baselineCount =
          baseline === "week"
            ? topic.weekAgoCount
            : (topic.predecessorTotalCount ?? topic.yesterdayCount);
        seen.set(key, {
          id: key,
          name: topic.predecessorNames?.join(" + ") ?? "Previous topic",
          count: baselineCount,
          center: topic.yesterdayCenter,
          spread: topic.yesterdaySpread,
          childIds: [topic.id],
          kind: topic.continuity,
        });
      }
    }
  }

  return Array.from(seen.values());
}
