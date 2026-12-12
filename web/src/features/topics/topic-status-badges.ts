import { type ComponentProps } from "react";
import {
  Ban,
  Bot,
  CircleAlert,
  Info,
  TriangleAlert,
  type IconComponent,
} from "@langfuse/icons";
import {
  primaryTopicLabel,
  stripLeadingTopicLabel,
} from "@langfuse/shared/topics";
import { type Badge } from "@/src/components/design-system/Badge/Badge";
import { groupColors } from "./topic-map-colors";

type BadgeColor = NonNullable<ComponentProps<typeof Badge>["color"]>;
export type CategoryBadgeColor = ReturnType<typeof groupColors>["badge"];

export type TopicStatusMeta = {
  label: string;
  originLabel: "Model decision" | "Langfuse system";
  color: BadgeColor;
  icon: IconComponent;
  description: string;
};

type TopicSummaryStatusKey =
  | "not_applicable"
  | "insufficient_input"
  | "input_too_large"
  | "empty_input"
  | "invalid_output"
  | "failed";

type TopicTraceDetailStatusKey = TopicSummaryStatusKey | "outlier";

const SUMMARY_STATUS_METADATA: Record<TopicSummaryStatusKey, TopicStatusMeta> =
  {
    not_applicable: {
      label: "Not applicable",
      originLabel: "Model decision",
      color: "outline",
      icon: Bot,
      description: "Model found nothing applicable for this facet.",
    },
    insufficient_input: {
      label: "Insufficient input",
      originLabel: "Model decision",
      color: "outline",
      icon: Bot,
      description: "Not enough readable trace content to summarize.",
    },
    input_too_large: {
      label: "Input too large",
      originLabel: "Langfuse system",
      color: "warning",
      icon: TriangleAlert,
      description: "Trace exceeded the 800k-char limit. Skipped (unbilled).",
    },
    empty_input: {
      label: "Empty input",
      originLabel: "Langfuse system",
      color: "filled",
      icon: Ban,
      description: "Trace had no readable content. Skipped (unbilled).",
    },
    invalid_output: {
      label: "Invalid output",
      originLabel: "Langfuse system",
      color: "error",
      icon: CircleAlert,
      description: "Model output failed validation and was dropped.",
    },
    failed: {
      label: "Failed",
      originLabel: "Langfuse system",
      color: "error",
      icon: CircleAlert,
      description: "Summarization or embedding failed due to a provider error.",
    },
  };

const TRACE_DETAIL_STATUS_METADATA: Record<
  TopicTraceDetailStatusKey,
  TopicStatusMeta
> = {
  ...SUMMARY_STATUS_METADATA,
  outlier: {
    label: "Unassigned",
    originLabel: "Langfuse system",
    color: "filled",
    icon: Info,
    description: "Summary did not fit closely into any topic cluster.",
  },
};

function normalizeSentinel(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

const SENTINEL_STRINGS = new Set([
  "",
  "n/a",
  "na",
  "none",
  "no applicable summary",
  "no summary",
  ...Object.entries(TRACE_DETAIL_STATUS_METADATA).flatMap(([key, meta]) => [
    normalizeSentinel(key),
    normalizeSentinel(meta.label),
  ]),
]);

/** Returns metadata for non-complete summary states only (`complete`, `assigned`, `outlier`, `awaiting_map` return null). */
export function getTopicSummaryStatus(
  outcome: string | null | undefined,
): TopicStatusMeta | null {
  if (!outcome || !Object.hasOwn(SUMMARY_STATUS_METADATA, outcome)) return null;
  return SUMMARY_STATUS_METADATA[outcome as TopicSummaryStatusKey];
}

/** Returns metadata for trace-detail hover rows (includes `outlier`, still excludes `awaiting_map` and `complete`). */
export function getTopicTraceDetailStatus(
  outcome: string | null | undefined,
): TopicStatusMeta | null {
  if (!outcome || !Object.hasOwn(TRACE_DETAIL_STATUS_METADATA, outcome)) {
    return null;
  }
  return TRACE_DETAIL_STATUS_METADATA[outcome as TopicTraceDetailStatusKey];
}

export function categoryLabelColor(
  label: string,
  labelColors?: ReadonlyMap<string, CategoryBadgeColor>,
): CategoryBadgeColor {
  const mapped = labelColors?.get(label);
  if (mapped) return mapped;
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) % 2147483647;
  }
  return groupColors(hash).badge;
}

export function labelColorsFromGroups(
  groups: ReadonlyArray<{
    kind: string;
    name: string;
    badgeColor: CategoryBadgeColor;
  }>,
): Map<string, CategoryBadgeColor> {
  return new Map(
    groups
      .filter((group) => group.kind === "label")
      .map((group) => [group.name, group.badgeColor]),
  );
}

export type TopicRowBadge =
  | { kind: "status"; meta: TopicStatusMeta }
  | { kind: "category"; text: string; color: CategoryBadgeColor };

/** Resolves at most one badge per row: non-complete status OR categorical label. */
export function resolveTopicRowBadge(params: {
  outcome: string | null | undefined;
  labels?: readonly string[] | null;
  labelColors?: ReadonlyMap<string, CategoryBadgeColor>;
}): TopicRowBadge | null {
  const status = getTopicSummaryStatus(params.outcome);
  if (status) return { kind: "status", meta: status };
  const label = primaryTopicLabel(params.labels ?? undefined);
  if (label) {
    return {
      kind: "category",
      text: label,
      color: categoryLabelColor(label, params.labelColors),
    };
  }
  return null;
}

/**
 * Returns displayable summary prose, or `null` when empty or sentinel-only.
 * Complete rows strip a redundant leading `<Label>: ` prefix when labeled;
 * non-complete rows preserve real non-sentinel prose alongside their badge.
 */
export function resolveTopicDisplaySummary(params: {
  summary: string | null | undefined;
  outcome: string | null | undefined;
  labels?: readonly string[] | null;
}): string | null {
  const raw = params.summary?.trim() ?? "";
  if (!raw) return null;
  if (!getTopicSummaryStatus(params.outcome)) {
    const cleaned = stripLeadingTopicLabel(
      raw,
      params.labels ?? undefined,
    ).trim();
    return cleaned || null;
  }
  return SENTINEL_STRINGS.has(normalizeSentinel(raw)) ? null : raw;
}
