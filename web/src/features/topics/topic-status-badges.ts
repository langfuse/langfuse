import { type ComponentProps } from "react";
import { Ban, Bot, CircleAlert, Info, TriangleAlert } from "@langfuse/icons";
import {
  primaryTopicLabel,
  stripLeadingTopicLabel,
  TOPIC_LABEL_COLORS,
  type TopicSummaryState,
} from "@langfuse/shared/topics";
import { type Badge } from "@/src/components/design-system/Badge/Badge";
import { type Facet } from "./facet-topics";
import { type TopicGroupDisplay } from "./topic-groups";

export type LabelColors = ReadonlyMap<string, TopicGroupDisplay["badgeColor"]>;
export type TopicRowBadge = Pick<
  ComponentProps<typeof Badge>,
  "text" | "color" | "leadingIcon"
> & {
  description?: string;
};

type SummaryStatus =
  | Exclude<TopicSummaryState, "complete">
  | "invalid_output"
  | "failed";

const statuses = new Map<string, TopicRowBadge>(
  Object.entries({
    not_applicable: {
      text: "Not applicable",
      color: "outline",
      leadingIcon: Bot,
      description: "Model found nothing applicable for this facet.",
    },
    insufficient_input: {
      text: "Insufficient input",
      color: "outline",
      leadingIcon: Bot,
      description: "Not enough readable trace content to summarize.",
    },
    input_too_large: {
      text: "Input too large",
      color: "warning",
      leadingIcon: TriangleAlert,
      description: "Trace exceeded the 800k-char limit.",
    },
    empty_input: {
      text: "Empty input",
      color: "filled",
      leadingIcon: Ban,
      description: "Trace had no readable content.",
    },
    invalid_output: {
      text: "Invalid output",
      color: "error",
      leadingIcon: CircleAlert,
      description: "Model output failed validation and was dropped.",
    },
    failed: {
      text: "Failed",
      color: "error",
      leadingIcon: CircleAlert,
      description: "Summarization or embedding failed due to a provider error.",
    },
  } satisfies Record<SummaryStatus, Required<TopicRowBadge>>),
);

// In trace lists the Topic column already shows this, not the summary badge.
export const unassignedBadge: TopicRowBadge = {
  text: "Unassigned",
  color: "filled",
  leadingIcon: Info,
  description: "Summary did not fit closely into any topic cluster.",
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
  "outlier",
  normalizeSentinel(unassignedBadge.text),
  ...Array.from(statuses).flatMap(([key, badge]) => [
    normalizeSentinel(key),
    normalizeSentinel(badge.text),
  ]),
]);

function fallbackLabelColor(label: string) {
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) % 2147483647;
  }
  return TOPIC_LABEL_COLORS[hash % TOPIC_LABEL_COLORS.length];
}

/** Picked colors, plus the automatic color of each label group on the map. */
export function facetLabelColors(
  facet: Pick<Facet, "labelColors">,
  groups: readonly TopicGroupDisplay[],
): LabelColors {
  return new Map([
    ...Object.entries(facet.labelColors),
    ...groups
      .filter((group) => group.kind === "label")
      .map((group) => [group.name, group.badgeColor] as const),
  ]);
}

/** A status takes priority over a label. Keep real prose, not placeholder summaries. */
export function topicSummary(
  row: {
    outcome: string | null;
    summary: string | null;
    labels?: readonly string[];
  },
  labelColors?: LabelColors,
): { badge?: TopicRowBadge; summary?: string } {
  const raw = row.summary?.trim() ?? "";
  const status = statuses.get(row.outcome ?? "");
  if (status) {
    return {
      badge: status,
      summary: SENTINEL_STRINGS.has(normalizeSentinel(raw)) ? undefined : raw,
    };
  }
  const label = primaryTopicLabel(row.labels);
  if (!label) return { summary: raw || undefined };
  return {
    badge: {
      text: label,
      color: labelColors?.get(label) ?? fallbackLabelColor(label),
    },
    summary: stripLeadingTopicLabel(raw, row.labels) || undefined,
  };
}
