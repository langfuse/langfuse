import {
  stripLeadingTopicLabel,
  type TopicSummaryState,
} from "@langfuse/shared/topics";
import { type ComponentProps } from "react";
import {
  Ban,
  Bot,
  CircleAlert,
  Clock,
  Info,
  TriangleAlert,
  type IconComponent,
} from "@langfuse/icons";
import { type Badge } from "@/src/components/design-system/Badge/Badge";

type BadgeColor = NonNullable<ComponentProps<typeof Badge>["color"]>;

export type TopicCategoryHue =
  | "violet"
  | "blue"
  | "amber"
  | "pink"
  | "green"
  | "teal";

/**
 * Every non-complete trace state that can appear in Topics surfaces:
 * - Persisted `TopicSummaryState` values (`not_applicable`, `insufficient_input`,
 *   `empty_input`, `input_too_large`),
 * - Clustering assignment states on `complete` rows (`awaiting_map`, `outlier`),
 * - Pipeline error states (`invalid_output`, `failed`) included for catalog completeness.
 */
export type TopicNonCompleteStatus =
  | Exclude<TopicSummaryState, "complete">
  | "awaiting_map"
  | "outlier"
  | "invalid_output"
  | "failed";

type TopicBadgeOrigin = "model" | "system";

export type TopicStatusMeta = {
  key: TopicNonCompleteStatus;
  label: string;
  origin: TopicBadgeOrigin;
  originLabel: string;
  originTag: string;
  color: BadgeColor;
  icon: IconComponent;
  persistedInSummaries: boolean;
  makesModelCall: boolean;
  description: string;
  codeNote: string;
};

export const TOPIC_STATUS_METADATA: Record<
  TopicNonCompleteStatus,
  TopicStatusMeta
> = {
  not_applicable: {
    key: "not_applicable",
    label: "Not applicable",
    origin: "model",
    originLabel: "Model decision",
    originTag: "LLM evaluated",
    color: "outline",
    icon: Bot,
    persistedInSummaries: true,
    makesModelCall: true,
    description:
      "The summary model read this trace and decided this facet has nothing to describe (for example, an automated run with no end-user text for Sentiment, or a clean run with no issues).",
    codeNote:
      "Model returned status='not_applicable' via buildTopicSummaryRequest.",
  },
  insufficient_input: {
    key: "insufficient_input",
    label: "Insufficient input",
    origin: "model",
    originLabel: "Model decision",
    originTag: "LLM evaluated · empty-output fallback",
    color: "outline",
    icon: Bot,
    persistedInSummaries: true,
    makesModelCall: true,
    description:
      "The summary model judged that missing or unreadable trace content prevented a decision. Langfuse also stores this state if the model marks a facet applicable without returning usable summary text.",
    codeNote:
      "Model returned status='insufficient_input', or worker downgraded empty applicable output.",
  },
  input_too_large: {
    key: "input_too_large",
    label: "Input too large",
    origin: "system",
    originLabel: "Langfuse system",
    originTag: "No model call · unbilled",
    color: "warning",
    icon: TriangleAlert,
    persistedInSummaries: true,
    makesModelCall: false,
    description:
      "Langfuse skipped summarization because the rendered trace transcript exceeded the 800,000-character input limit. No model call was made and no summary tokens were billed.",
    codeNote:
      "Worker threw TopicInputTooLarge before calling the model (LANGFUSE_TOPICS_MAX_INPUT_CHARACTERS).",
  },
  empty_input: {
    key: "empty_input",
    label: "Empty input",
    origin: "system",
    originLabel: "Langfuse system",
    originTag: "No model call · unbilled",
    color: "filled",
    icon: Ban,
    persistedInSummaries: true,
    makesModelCall: false,
    description:
      "Langfuse skipped summarization because the trace transcript contained no readable content for this run. No model call was made and no summary tokens were billed.",
    codeNote:
      "prepareAssembledTopicTranscript(transcript).hasContent was false.",
  },
  awaiting_map: {
    key: "awaiting_map",
    label: "Awaiting update",
    origin: "system",
    originLabel: "Langfuse system",
    originTag: "Clustering pipeline",
    color: "filled",
    icon: Clock,
    persistedInSummaries: false,
    makesModelCall: true,
    description:
      "A complete summary exists, but it has not been assigned to the published topic map yet. It will be placed on the next map update.",
    codeNote:
      "Derived in currentResultsSql when processing_state='complete' and no matching assignment exists.",
  },
  outlier: {
    key: "outlier",
    label: "Unassigned",
    origin: "system",
    originLabel: "Langfuse system",
    originTag: "Clustering pipeline",
    color: "filled",
    icon: Info,
    persistedInSummaries: false,
    makesModelCall: true,
    description:
      "A complete summary was evaluated by the topic map, but it did not fit closely enough into any discovered topic cluster.",
    codeNote:
      "Derived in currentResultsSql when matched=true and topic_stable_id=''.",
  },
  invalid_output: {
    key: "invalid_output",
    label: "Invalid output",
    origin: "system",
    originLabel: "Langfuse system",
    originTag: "Output validation · not stored",
    color: "error",
    icon: CircleAlert,
    persistedInSummaries: false,
    makesModelCall: true,
    description:
      "Langfuse rejected the summary model's output because it failed schema validation, exceeded 2,000 characters, or omitted a required category label. Valid sibling facets still persist.",
    codeNote:
      "topicSummaryOutputError / ZodError in summarizeAssembledTrace (transient metric, not a ClickHouse enum).",
  },
  failed: {
    key: "failed",
    label: "Failed",
    origin: "system",
    originLabel: "Langfuse system",
    originTag: "Processing error · not stored",
    color: "error",
    icon: CircleAlert,
    persistedInSummaries: false,
    makesModelCall: true,
    description:
      "Summarization or embedding failed due to a provider error (rate limit, timeout, authentication, or service outage). Retryable errors are requeued automatically.",
    codeNote:
      "TopicsProviderUnavailable in processTopicsTrace (transient outcome, not a ClickHouse summary enum).",
  },
};

export const MODEL_DECIDED_STATUSES: readonly TopicNonCompleteStatus[] = [
  "not_applicable",
  "insufficient_input",
];

export const SYSTEM_PERSISTED_STATUSES: readonly TopicNonCompleteStatus[] = [
  "input_too_large",
  "empty_input",
];

export const SYSTEM_PIPELINE_STATUSES: readonly TopicNonCompleteStatus[] = [
  "awaiting_map",
  "outlier",
  "invalid_output",
  "failed",
];

const SENTINEL_STRINGS = new Set([
  "",
  "n/a",
  "na",
  "none",
  "no applicable summary",
  "no summary",
  ...Object.values(TOPIC_STATUS_METADATA).flatMap((meta) => [
    normalizeSentinel(meta.key),
    normalizeSentinel(meta.label),
  ]),
]);

function normalizeSentinel(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

/**
 * Returns displayable summary prose, or `null` when empty or sentinel-only.
 * - Complete rows strip a redundant leading `<Label>: ` prefix when a label badge is shown.
 * - Non-complete rows keep real prose alongside the status badge, while dropping bare status sentinels.
 */
export function resolveDisplaySummary(params: {
  summary: string | null | undefined;
  state: TopicSummaryState | TopicNonCompleteStatus;
  categoryLabel?: string | null;
}): string | null {
  const raw = params.summary?.trim() ?? "";
  if (!raw) return null;
  if (params.state === "complete") {
    const cleaned = stripLeadingTopicLabel(
      raw,
      params.categoryLabel ? [params.categoryLabel] : undefined,
    ).trim();
    return cleaned || null;
  }
  return SENTINEL_STRINGS.has(normalizeSentinel(raw)) ? null : raw;
}

export type PrototypeTraceRow = {
  traceId: string;
  topicName: string | null;
  topicSwatchClass: string;
  timestampLabel: string;
  state: "complete" | TopicNonCompleteStatus;
  categoryLabel?: {
    text: string;
    color: TopicCategoryHue;
    description?: string;
  };
  summary: string | null;
};

export type PrototypeDatasetKey =
  | "short-sentiment"
  | "medium-outcome"
  | "mixed-custom"
  | "non-complete-with-summary";

export const PROTOTYPE_DATASETS: Record<
  PrototypeDatasetKey,
  {
    title: string;
    facetName: string;
    subtitle: string;
    rows: PrototypeTraceRow[];
  }
> = {
  "short-sentiment": {
    title: "Short uniform labels (Sentiment v2 + non-summary states)",
    facetName: "Sentiment",
    subtitle:
      "Uniform 5-8 character category labels alongside model-decided and Langfuse-enforced states.",
    rows: [
      {
        traceId: "tr-9a41c82b",
        topicName: "Frustration with repeated failed edits",
        topicSwatchClass: "bg-category-violet-highlight",
        timestampLabel: "4m ago",
        state: "complete",
        categoryLabel: {
          text: "Negative",
          color: "violet",
          description:
            "Dissatisfied with the assistant, even calmly: says it is wrong, corrects it, repeats a request.",
        },
        summary:
          "Negative: user reported that a suggested SQL fix failed again.",
      },
      {
        traceId: "tr-7c18f04e",
        topicName: "Thanks after a successful fix",
        topicSwatchClass: "bg-category-blue-highlight",
        timestampLabel: "9m ago",
        state: "complete",
        categoryLabel: {
          text: "Positive",
          color: "blue",
          description: "Approves the result or thanks the assistant.",
        },
        summary:
          "user praised the concise migration checklist and confirmed it worked.",
      },
      {
        traceId: "tr-6e02d19a",
        topicName: "Plain follow-up questions",
        topicSwatchClass: "bg-category-pink-highlight",
        timestampLabel: "14m ago",
        state: "complete",
        categoryLabel: {
          text: "Neutral",
          color: "pink",
          description:
            "Requests, answers and questions without a reaction to the assistant.",
        },
        summary:
          "user gave a procedural request to filter rows by environment.",
      },
      {
        traceId: "tr-5b89a31c",
        topicName: "Pushback on incorrect answers",
        topicSwatchClass: "bg-category-amber-highlight",
        timestampLabel: "21m ago",
        state: "complete",
        categoryLabel: {
          text: "Mixed",
          color: "amber",
          description:
            "Both positive approval and negative dissatisfaction matter.",
        },
        summary:
          "user approved the chart layout but corrected a wrong date grouping.",
      },
      {
        traceId: "tr-4d77e20f",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "32m ago",
        state: "not_applicable",
        summary: "",
      },
      {
        traceId: "tr-3f61b48d",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "47m ago",
        state: "input_too_large",
        summary: "",
      },
      {
        traceId: "tr-2a50c93e",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "1h ago",
        state: "insufficient_input",
        summary: "",
      },
      {
        traceId: "tr-1c39a07b",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "2h ago",
        state: "empty_input",
        summary: "",
      },
    ],
  },
  "medium-outcome": {
    title: "Medium labels (Outcome v2 + non-summary states)",
    facetName: "Outcome",
    subtitle:
      "Multi-word built-in category labels (7-13 characters) with status badges mixed into the same table.",
    rows: [
      {
        traceId: "tr-8f12c401",
        topicName: "SQL query generation",
        topicSwatchClass: "bg-category-green-highlight",
        timestampLabel: "3m ago",
        state: "complete",
        categoryLabel: {
          text: "Completed",
          color: "green",
          description:
            "The answer was given or a tool result confirms the action.",
        },
        summary:
          "returned a parameterized query filtering orders by signup month with verified syntax.",
      },
      {
        traceId: "tr-7b23d519",
        topicName: "Partial export workaround",
        topicSwatchClass: "bg-category-blue-highlight",
        timestampLabel: "11m ago",
        state: "complete",
        categoryLabel: {
          text: "Partial",
          color: "blue",
          description: "Part of the request was delivered.",
        },
        summary:
          "exported trace metadata to CSV but skipped nested score breakdown columns.",
      },
      {
        traceId: "tr-6c34e628",
        topicName: "Account selection clarification",
        topicSwatchClass: "bg-category-amber-highlight",
        timestampLabel: "18m ago",
        state: "complete",
        categoryLabel: {
          text: "Needs input",
          color: "amber",
          description:
            "The run waits on the user for a clarification or approval.",
        },
        summary:
          "asked which of two production workspaces should receive the new webhook rule.",
      },
      {
        traceId: "tr-5d45f737",
        topicName: "Missing export format",
        topicSwatchClass: "bg-category-violet-highlight",
        timestampLabel: "25m ago",
        state: "complete",
        categoryLabel: {
          text: "Not supported",
          color: "violet",
          description:
            "The request needs a capability the assistant, its tools or the application lacks.",
        },
        summary:
          "explained that scheduled Parquet exports are not available and offered JSONL instead.",
      },
      {
        traceId: "tr-4e56a846",
        topicName: "Unverified calendar action",
        topicSwatchClass: "bg-category-pink-highlight",
        timestampLabel: "39m ago",
        state: "complete",
        categoryLabel: {
          text: "Unconfirmed",
          color: "pink",
          description:
            "The assistant says an action happened, but no result confirms it.",
        },
        summary:
          "claimed the alert threshold was updated, but no API tool result confirms the write.",
      },
      {
        traceId: "tr-3f67b955",
        topicName: "Tool failure before reply",
        topicSwatchClass: "bg-category-teal-highlight",
        timestampLabel: "52m ago",
        state: "complete",
        categoryLabel: {
          text: "Not completed",
          color: "teal",
          description:
            "The run stopped, was blocked or declined a possible request.",
        },
        summary:
          "stopped after two upstream search timeouts without delivering an answer.",
      },
      {
        traceId: "tr-2a78c064",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "1h ago",
        state: "input_too_large",
        summary: "",
      },
      {
        traceId: "tr-1b89d173",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "2h ago",
        state: "insufficient_input",
        summary:
          "Only the initial user prompt survived ingestion; no assistant reply or tool output is present.",
      },
    ],
  },
  "mixed-custom": {
    title: "Mixed very-short & very-long custom labels + status badges",
    facetName: "Support Triage",
    subtitle:
      "Stress test comparing 2-character tags (P0, OK) against 35-45 character custom category labels and system/model statuses.",
    rows: [
      {
        traceId: "tr-a104f92c",
        topicName: "Production outage escalation",
        topicSwatchClass: "bg-category-violet-highlight",
        timestampLabel: "2m ago",
        state: "complete",
        categoryLabel: {
          text: "P0",
          color: "violet",
          description:
            "Immediate outage or data-loss impact requiring on-call escalation.",
        },
        summary:
          "Reported webhook ingestion failing across EU workers after certificate rotation.",
      },
      {
        traceId: "tr-b215e83d",
        topicName: "Refund escalation workflow",
        topicSwatchClass: "bg-category-pink-highlight",
        timestampLabel: "7m ago",
        state: "complete",
        categoryLabel: {
          text: "Customer Requested Refund After Escalation",
          color: "pink",
          description:
            "Escalated billing dispute where the customer explicitly requested a credit or refund.",
        },
        summary:
          "Customer requested a prorated refund after double-billed seats remained unresolved across two tickets.",
      },
      {
        traceId: "tr-c326d74e",
        topicName: "Routine docs lookup",
        topicSwatchClass: "bg-category-green-highlight",
        timestampLabel: "15m ago",
        state: "complete",
        categoryLabel: {
          text: "OK",
          color: "green",
          description: "Self-served cleanly without follow-up action.",
        },
        summary:
          "Answered how to configure OpenTelemetry batch flush intervals in Python SDK.",
      },
      {
        traceId: "tr-d437c65f",
        topicName: "Invoice & seat discrepancies",
        topicSwatchClass: "bg-category-amber-highlight",
        timestampLabel: "24m ago",
        state: "complete",
        categoryLabel: {
          text: "Billing & Subscription Mismatch",
          color: "amber",
          description:
            "Plan entitlements, seat counts, or invoice line items disagree with workspace usage.",
        },
        summary:
          "Flagged that annual invoice seat count did not reflect three removed members.",
      },
      {
        traceId: "tr-e548b56a",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "38m ago",
        state: "input_too_large",
        summary: "",
      },
      {
        traceId: "tr-f659a47b",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "49m ago",
        state: "not_applicable",
        summary: "",
      },
      {
        traceId: "tr-076a938c",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "1h ago",
        state: "insufficient_input",
        summary: "",
      },
      {
        traceId: "tr-187b829d",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "2h ago",
        state: "awaiting_map",
        categoryLabel: {
          text: "Billing & Subscription Mismatch",
          color: "amber",
          description:
            "Plan entitlements, seat counts, or invoice line items disagree with workspace usage.",
        },
        summary:
          "Asked why usage alerts triggered before the monthly quota reset date.",
      },
    ],
  },
  "non-complete-with-summary": {
    title: "Non-complete states: with real summary vs. sentinel-only",
    facetName: "Issues",
    subtitle:
      "Rows with a non-complete state AND real non-sentinel prose render both the status badge and the summary; sentinel-only rows render only the badge.",
    rows: [
      {
        traceId: "tr-901a2b3c",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "5m ago",
        state: "not_applicable",
        summary:
          "Automated nightly sync completed cleanly; no user-facing error or broken step occurred.",
      },
      {
        traceId: "tr-902b3c4d",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "12m ago",
        state: "not_applicable",
        summary: "not_applicable",
      },
      {
        traceId: "tr-903c4d5e",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "19m ago",
        state: "insufficient_input",
        summary:
          "Captured final tool retry error, but the user request and earlier messages were missing from the trace.",
      },
      {
        traceId: "tr-904d5e6f",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "27m ago",
        state: "insufficient_input",
        summary: "No applicable summary.",
      },
      {
        traceId: "tr-905e6f7a",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "34m ago",
        state: "input_too_large",
        summary: "",
      },
      {
        traceId: "tr-906f7a8b",
        topicName: null,
        topicSwatchClass: "bg-category-neutral-highlight",
        timestampLabel: "41m ago",
        state: "empty_input",
        summary: "Empty input",
      },
    ],
  },
};
