import { useState } from "react";
import { ChevronRight } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { cn } from "@/src/utils/tailwind";
import { TopicStatusOrLabelBadge } from "./TopicStatusOrLabelBadge";
import {
  MODEL_DECIDED_STATUSES,
  PROTOTYPE_DATASETS,
  resolveDisplaySummary,
  SYSTEM_PERSISTED_STATUSES,
  SYSTEM_PIPELINE_STATUSES,
  TOPIC_STATUS_METADATA,
  type PrototypeDatasetKey,
  type PrototypeTraceRow,
  type TopicNonCompleteStatus,
} from "./topic-status-badges";

type AlignmentOption = "column" | "inline" | "stacked";
type RowDensity = "compact" | "wrapped";

export type TopicSummaryBadgesPrototypeProps =
  | { mode: "catalog" }
  | {
      mode: "comparison";
      initialDataset?: PrototypeDatasetKey;
      initialDensity?: RowDensity;
    }
  | {
      mode: "dataset";
      dataset: PrototypeDatasetKey;
      options: readonly AlignmentOption[];
      initialDensity?: RowDensity;
    }
  | { mode: "narrow-surfaces" };

const ALIGNMENT_META: Record<
  AlignmentOption,
  { title: string; subtitle: string }
> = {
  column: {
    title: "Option A · Dedicated bounded badge column (160px)",
    subtitle:
      "Fixed-width Label / Status column keeps every summary left-aligned on one vertical rail. Long custom labels truncate cleanly with full text and origin details on hover.",
  },
  inline: {
    title: "Option B · Inline leading badge in Summary cell",
    subtitle:
      "Zero extra column chrome and no blank column on unlabeled facets. Short uniform labels scan cleanly, while mixed short/long labels create a ragged summary start.",
  },
  stacked: {
    title: "Option C · Stacked badge header above summary",
    subtitle:
      "Badge sits on a top line inside the Summary cell so even long custom labels stay mostly untruncated while every summary keeps a clean full-width left rail underneath.",
  },
};

const DATASET_TABS: readonly { key: PrototypeDatasetKey; label: string }[] = [
  { key: "short-sentiment", label: "Short (Sentiment)" },
  { key: "medium-outcome", label: "Medium (Outcome)" },
  { key: "mixed-custom", label: "Mixed custom" },
  { key: "non-complete-with-summary", label: "Non-complete + summary" },
];

function hasRowBadge(row: PrototypeTraceRow): boolean {
  return row.state !== "complete" || Boolean(row.categoryLabel);
}

/** Strictly renders at most one badge per row: non-complete status OR category label. */
function RowBadge({
  row,
  shouldWrap = false,
  showEmptyPlaceholder = false,
}: {
  row: PrototypeTraceRow;
  shouldWrap?: boolean;
  showEmptyPlaceholder?: boolean;
}) {
  if (row.state !== "complete") {
    return (
      <span className="inline-flex max-w-full min-w-0 items-center">
        <TopicStatusOrLabelBadge
          kind="status"
          status={row.state}
          shouldWrap={shouldWrap}
        />
      </span>
    );
  }

  if (row.categoryLabel) {
    return (
      <span className="inline-flex max-w-full min-w-0 items-center">
        <TopicStatusOrLabelBadge
          kind="category"
          text={row.categoryLabel.text}
          color={row.categoryLabel.color}
          description={row.categoryLabel.description}
          shouldWrap={shouldWrap}
        />
      </span>
    );
  }

  return (
    <span className="text-muted-foreground font-mono text-xs">
      {showEmptyPlaceholder ? "—" : ""}
    </span>
  );
}

function TopicCell({
  row,
  compact,
}: {
  row: PrototypeTraceRow;
  compact: boolean;
}) {
  const label = row.topicName ?? "—";
  return (
    <span
      className={cn(
        "flex min-w-0 gap-2",
        compact ? "items-center" : "items-start",
      )}
    >
      {row.topicName && (
        <span
          aria-hidden
          className={cn(
            "size-2.5 shrink-0 rounded-xs",
            row.topicSwatchClass,
            !compact && "mt-1",
          )}
        />
      )}
      <span
        className={cn(
          "min-w-0 text-xs",
          row.topicName ? "text-foreground" : "text-muted-foreground",
          compact ? "truncate" : "break-words whitespace-normal",
        )}
        title={label}
      >
        {label}
      </span>
    </span>
  );
}

function PrototypeTable({
  rows,
  alignment,
  density,
  showTopicColumn = true,
}: {
  rows: readonly PrototypeTraceRow[];
  alignment: AlignmentOption;
  density: RowDensity;
  showTopicColumn?: boolean;
}) {
  const compact = density === "compact";
  const meta = ALIGNMENT_META[alignment];

  return (
    <section
      aria-label={meta.title}
      className="bg-background overflow-hidden rounded-lg border"
    >
      <header className="bg-muted/40 flex flex-col gap-0.5 border-b px-4 py-2.5">
        <h3 className="text-foreground text-sm font-bold">{meta.title}</h3>
        <p className="text-muted-foreground text-xs">{meta.subtitle}</p>
      </header>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-collapse text-left text-xs">
          <thead>
            <tr className="text-muted-foreground border-b">
              <th className="w-28 px-3 py-2 font-normal">Trace ID</th>
              {showTopicColumn && (
                <th className="w-48 px-3 py-2 font-normal">Topic</th>
              )}
              {alignment === "column" && (
                <th className="w-44 px-3 py-2 font-normal">Label / Status</th>
              )}
              <th className="px-3 py-2 font-normal">Summary</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((row) => {
              const displaySummary = resolveDisplaySummary({
                summary: row.summary,
                state: row.state,
                categoryLabel: row.categoryLabel?.text,
              });
              const hasBadge = hasRowBadge(row);

              return (
                <tr key={row.traceId} className="hover:bg-muted/30 align-top">
                  <td className="px-3 py-2">
                    <span
                      className="text-link block truncate font-mono text-xs"
                      title={row.traceId}
                    >
                      {row.traceId}
                    </span>
                  </td>
                  {showTopicColumn && (
                    <td className="px-3 py-2">
                      <TopicCell row={row} compact={compact} />
                    </td>
                  )}
                  {alignment === "column" && (
                    <td className="px-3 py-2">
                      <div className="flex min-w-0 items-center">
                        <RowBadge
                          row={row}
                          shouldWrap={!compact}
                          showEmptyPlaceholder
                        />
                      </div>
                    </td>
                  )}
                  <td className="px-3 py-2">
                    {alignment === "column" && (
                      <SummaryText
                        text={displaySummary}
                        compact={compact}
                        mutedPlaceholder={row.state !== "complete"}
                      />
                    )}
                    {alignment === "inline" && (
                      <div
                        className={cn(
                          "flex min-w-0 gap-2",
                          compact ? "items-center" : "items-start",
                        )}
                      >
                        {hasBadge && (
                          <span className="inline-flex max-w-48 min-w-0 shrink-0 items-center">
                            <RowBadge row={row} />
                          </span>
                        )}
                        {displaySummary && (
                          <span
                            className={cn(
                              "text-foreground min-w-0 flex-1 text-xs leading-relaxed",
                              compact
                                ? "truncate"
                                : "break-words whitespace-pre-wrap",
                            )}
                            title={displaySummary}
                          >
                            {displaySummary}
                          </span>
                        )}
                      </div>
                    )}
                    {alignment === "stacked" && (
                      <div className="flex min-w-0 flex-col gap-1">
                        {hasBadge && (
                          <div className="flex min-w-0 items-center">
                            <RowBadge row={row} shouldWrap />
                          </div>
                        )}
                        {displaySummary && (
                          <span
                            className={cn(
                              "text-foreground min-w-0 text-xs leading-relaxed",
                              compact
                                ? "truncate"
                                : "break-words whitespace-pre-wrap",
                            )}
                            title={displaySummary}
                          >
                            {displaySummary}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SummaryText({
  text,
  compact,
  mutedPlaceholder,
}: {
  text: string | null;
  compact: boolean;
  mutedPlaceholder: boolean;
}) {
  if (!text) {
    return (
      <span className="text-muted-foreground font-mono text-xs">
        {mutedPlaceholder ? "—" : ""}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "text-foreground block min-w-0 text-xs leading-relaxed",
        compact ? "truncate" : "break-words whitespace-pre-wrap",
      )}
      title={text}
    >
      {text}
    </span>
  );
}

function StatusCatalogGroup({
  title,
  subtitle,
  statuses,
}: {
  title: string;
  subtitle: string;
  statuses: readonly TopicNonCompleteStatus[];
}) {
  return (
    <section className="bg-background rounded-lg border">
      <header className="bg-muted/40 flex flex-col gap-0.5 border-b px-4 py-2.5">
        <h3 className="text-foreground text-sm font-bold">{title}</h3>
        <p className="text-muted-foreground text-xs">{subtitle}</p>
      </header>
      <div className="divide-y">
        {statuses.map((statusKey) => {
          const meta = TOPIC_STATUS_METADATA[statusKey];
          return (
            <div
              key={statusKey}
              className="grid grid-cols-[180px_140px_minmax(0,1fr)] items-start gap-4 px-4 py-3 text-xs"
            >
              <div className="flex min-w-0 items-center">
                <TopicStatusOrLabelBadge kind="status" status={statusKey} />
              </div>
              <div className="flex flex-col gap-0.5 font-mono text-[11px]">
                <span className="text-foreground">{meta.originLabel}</span>
                <span className="text-muted-foreground">{meta.key}</span>
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-foreground leading-relaxed">
                  {meta.description}
                </p>
                <p className="text-muted-foreground font-mono text-[11px]">
                  {meta.codeNote}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function CatalogView() {
  return (
    <div className="flex max-w-5xl flex-col gap-5 p-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-foreground text-base font-bold">
          Topics status & categorical label badge grammar
        </h2>
        <p className="text-muted-foreground text-xs">
          Hover or focus any badge to inspect its origin tooltip (Model decision
          vs. Langfuse system vs. Model · Category label).
        </p>
      </div>

      <StatusCatalogGroup
        title="Model-decided non-summary states"
        subtitle="The summary LLM read the trace transcript and explicitly decided this facet has no applicable summary."
        statuses={MODEL_DECIDED_STATUSES}
      />

      <StatusCatalogGroup
        title="Langfuse system-enforced states (stored without a model call)"
        subtitle="Written directly by the Topics worker before calling the summary model. Unbilled in billable_events."
        statuses={SYSTEM_PERSISTED_STATUSES}
      />

      <StatusCatalogGroup
        title="Langfuse system pipeline & error states"
        subtitle="Outlier clustering state (outlier) and transient processing failures (not stored as summary rows). awaiting_map is intentionally excluded from row badge slots."
        statuses={SYSTEM_PIPELINE_STATUSES}
      />

      <section className="bg-background rounded-lg border">
        <header className="bg-muted/40 flex flex-col gap-0.5 border-b px-4 py-2.5">
          <h3 className="text-foreground text-sm font-bold">
            Categorical facet labels (shared badge grammar)
          </h3>
          <p className="text-muted-foreground text-xs">
            Tinted category hues match Treemap and Scatter group colors. No
            leading icon, keeping domain categories visually distinct from
            model/system status pills.
          </p>
        </header>
        <div className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground w-28 text-xs">
              Sentiment v2
            </span>
            <TopicStatusOrLabelBadge
              kind="category"
              text="Negative"
              color="violet"
              description="Dissatisfied with the assistant, even calmly: says it is wrong, corrects it, repeats a request."
            />
            <TopicStatusOrLabelBadge
              kind="category"
              text="Positive"
              color="blue"
              description="Approves the result or thanks the assistant."
            />
            <TopicStatusOrLabelBadge
              kind="category"
              text="Mixed"
              color="amber"
              description="Both positive approval and negative dissatisfaction matter."
            />
            <TopicStatusOrLabelBadge
              kind="category"
              text="Neutral"
              color="pink"
              description="Requests, answers and questions without a reaction to the assistant."
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground w-28 text-xs">
              Outcome v2
            </span>
            <TopicStatusOrLabelBadge
              kind="category"
              text="Completed"
              color="green"
              description="The answer was given or a tool result confirms the action."
            />
            <TopicStatusOrLabelBadge
              kind="category"
              text="Partial"
              color="blue"
              description="Part of the request was delivered."
            />
            <TopicStatusOrLabelBadge
              kind="category"
              text="Needs input"
              color="amber"
              description="The run waits on the user for a clarification or approval."
            />
            <TopicStatusOrLabelBadge
              kind="category"
              text="Not supported"
              color="violet"
              description="The request needs a capability the assistant, its tools or the application lacks."
            />
            <TopicStatusOrLabelBadge
              kind="category"
              text="Unconfirmed"
              color="pink"
              description="The assistant says an action happened, but no result confirms it."
            />
            <TopicStatusOrLabelBadge
              kind="category"
              text="Not completed"
              color="teal"
              description="The run stopped, was blocked or declined a possible request."
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground w-28 text-xs">
              Custom labels
            </span>
            <TopicStatusOrLabelBadge
              kind="category"
              text="P0"
              color="violet"
              description="Immediate outage or data-loss impact."
            />
            <TopicStatusOrLabelBadge
              kind="category"
              text="SDK"
              color="green"
              description="SDK installation or client configuration question."
            />
            <TopicStatusOrLabelBadge
              kind="category"
              text="Billing & Subscription Mismatch"
              color="amber"
              description="Plan entitlements, seat counts, or invoice line items disagree with usage."
            />
            <TopicStatusOrLabelBadge
              kind="category"
              text="Customer Requested Refund After Escalation"
              color="pink"
              description="Escalated billing dispute requesting a credit or refund."
            />
          </div>
        </div>
      </section>
    </div>
  );
}

function NarrowSurfacesView() {
  const drawerRows = PROTOTYPE_DATASETS["mixed-custom"].rows.slice(0, 6);
  const mobileRows = [
    PROTOTYPE_DATASETS["mixed-custom"].rows[0]!,
    PROTOTYPE_DATASETS["mixed-custom"].rows[1]!,
    PROTOTYPE_DATASETS["mixed-custom"].rows[4]!,
    PROTOTYPE_DATASETS["non-complete-with-summary"].rows[1]!,
  ];

  const traceDetailRows: {
    id: string;
    facet: string;
    badge?:
      | { kind: "topic"; text: string; color: "violet" | "blue" | "amber" }
      | {
          kind: "category";
          text: string;
          color: "violet" | "blue" | "amber" | "pink";
          description?: string;
        }
      | { kind: "status"; status: TopicNonCompleteStatus };
    summary: string | null;
  }[] = [
    {
      id: "intent",
      facet: "Intent",
      badge: {
        kind: "topic",
        text: "Billing & seat discrepancies",
        color: "violet",
      },
      summary:
        "Investigate why the annual invoice still included three removed workspace seats.",
    },
    {
      id: "sentiment",
      facet: "Sentiment",
      badge: {
        kind: "category",
        text: "Negative",
        color: "violet",
        description: "User expressed dissatisfaction or corrected the model.",
      },
      summary:
        "user expressed frustration after billing support gave conflicting seat counts.",
    },
    {
      id: "outcome",
      facet: "Outcome",
      badge: { kind: "status", status: "input_too_large" },
      summary: null,
    },
    {
      id: "issues",
      facet: "Issues",
      badge: { kind: "status", status: "not_applicable" },
      summary:
        "Escalation handoff succeeded with verified invoice IDs; no model handling issue occurred.",
    },
    {
      id: "triage",
      facet: "Support Triage",
      badge: {
        kind: "category",
        text: "Customer Requested Refund After Escalation",
        color: "pink",
        description: "Escalated billing dispute requesting a credit or refund.",
      },
      summary:
        "Customer requested a prorated credit for three unused seats after escalation.",
    },
  ];

  return (
    <div className="flex flex-col gap-6 p-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-foreground text-base font-bold">
          Narrow containers: Scatter side drawer, Mobile trace list & Trace
          Details hover card
        </h2>
        <p className="text-muted-foreground text-xs">
          Comparing how variable-length category labels and non-summary status
          badges behave when horizontal space is constrained (375px–520px).
        </p>
      </div>

      <div className="flex flex-wrap items-start gap-6">
        {/* Narrow Scatter side panel (~520px) comparing Option C stacked */}
        <div className="flex w-[520px] max-w-full flex-col gap-2">
          <span className="text-muted-foreground font-mono text-xs">
            Narrow Scatter drawer (520px) · Option C stacked inside Summary
          </span>
          <PrototypeTable
            rows={drawerRows}
            alignment="stacked"
            density="wrapped"
            showTopicColumn={false}
          />
        </div>

        {/* Mobile trace list (~375px) mirroring TopicMobileTraceList.tsx */}
        <div className="flex w-[375px] max-w-full flex-col gap-2">
          <span className="text-muted-foreground font-mono text-xs">
            Mobile trace list (375px) · mirrors TopicMobileTraceList
          </span>
          <div className="bg-background overflow-hidden rounded-lg border">
            <div className="bg-muted/40 border-b px-4 py-2.5">
              <h3 className="text-foreground text-sm font-bold">
                Support Triage · Traces
              </h3>
            </div>
            <ul className="divide-y">
              {mobileRows.map((row) => {
                const displaySummary = resolveDisplaySummary({
                  summary: row.summary,
                  state: row.state,
                  categoryLabel: row.categoryLabel?.text,
                });
                return (
                  <li key={row.traceId} className="flex flex-col gap-2 p-4">
                    <div className="flex items-start justify-between gap-2 text-xs">
                      <span className="text-muted-foreground [overflow-wrap:anywhere]">
                        {row.topicName ?? "No topic"}
                      </span>
                      <span className="text-muted-foreground shrink-0">
                        {row.timestampLabel}
                      </span>
                    </div>
                    {hasRowBadge(row) && (
                      <div className="flex flex-wrap items-center gap-1">
                        <RowBadge row={row} shouldWrap />
                      </div>
                    )}
                    {displaySummary && (
                      <p className="text-foreground text-sm leading-snug [overflow-wrap:anywhere]">
                        {displaySummary}
                      </p>
                    )}
                    <div className="text-muted-foreground flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-mono" title={row.traceId}>
                        {row.traceId}
                      </span>
                      <span className="text-link inline-flex shrink-0 items-center gap-0.5">
                        Open trace <ChevronRight size="sm" aria-hidden />
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        {/* Trace Details hover card (~460px) mirroring ObservabilityEntityDetailHeader */}
        <div className="flex w-[460px] max-w-full flex-col gap-2">
          <span className="text-muted-foreground font-mono text-xs">
            Trace header hover card (460px) · mirrors TraceTopicsDetails
          </span>
          <div className="bg-popover text-popover-foreground rounded-lg border px-4 shadow-md">
            <div className="flex items-center justify-between gap-2 border-b py-2.5">
              <span className="text-sm font-bold">Topics · trace-7f3a</span>
              <span className="text-link text-xs font-bold">
                Open in Topics →
              </span>
            </div>
            {traceDetailRows.map((item) => {
              const displaySummary = resolveDisplaySummary({
                summary: item.summary,
                state:
                  item.badge?.kind === "status"
                    ? item.badge.status
                    : "complete",
                categoryLabel:
                  item.badge?.kind === "category" ? item.badge.text : undefined,
              });
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-1.5 border-b py-3 last:border-b-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-muted-foreground text-sm">
                      {item.facet}
                    </span>
                    {item.badge && (
                      <div className="flex min-w-0 items-center justify-end">
                        {item.badge.kind === "category" && (
                          <TopicStatusOrLabelBadge
                            kind="category"
                            text={item.badge.text}
                            color={item.badge.color}
                            description={item.badge.description}
                            shouldWrap
                          />
                        )}
                        {item.badge.kind === "topic" && (
                          <Badge
                            text={item.badge.text}
                            color={item.badge.color}
                            size="sm"
                            shouldWrap
                          />
                        )}
                        {item.badge.kind === "status" && (
                          <TopicStatusOrLabelBadge
                            kind="status"
                            status={item.badge.status}
                            shouldWrap
                          />
                        )}
                      </div>
                    )}
                  </div>
                  {displaySummary && (
                    <p className="text-foreground text-sm text-pretty">
                      {displaySummary}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function DensityToggle({
  density,
  onChange,
}: {
  density: RowDensity;
  onChange: (next: RowDensity) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Row height"
      className="bg-muted inline-flex items-center gap-0.5 rounded-md p-0.5 text-xs"
    >
      {(["compact", "wrapped"] as const).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={density === option}
          onClick={() => onChange(option)}
          className={cn(
            "rounded-sm px-2.5 py-1 transition-colors",
            density === option
              ? "bg-background text-foreground font-bold shadow-xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option === "compact" ? "Compact (1 line)" : "Wrapped (multi-line)"}
        </button>
      ))}
    </div>
  );
}

function getInitialDataset(
  props: TopicSummaryBadgesPrototypeProps,
): PrototypeDatasetKey {
  if (props.mode === "comparison") {
    return props.initialDataset ?? "mixed-custom";
  }
  if (props.mode === "dataset") {
    return props.dataset;
  }
  return "mixed-custom";
}

/**
 * Storybook UX prototype comparing Topics status badges, categorical facet
 * label badges, hover explanations, and variable-length table alignment options.
 */
export function TopicSummaryBadgesPrototype(
  props: TopicSummaryBadgesPrototypeProps,
) {
  const [selectedDataset, setSelectedDataset] = useState<PrototypeDatasetKey>(
    () => getInitialDataset(props),
  );
  const [density, setDensity] = useState<RowDensity>(
    props.mode === "comparison" || props.mode === "dataset"
      ? (props.initialDensity ?? "compact")
      : "compact",
  );

  if (props.mode === "catalog") {
    return <CatalogView />;
  }

  if (props.mode === "narrow-surfaces") {
    return <NarrowSurfacesView />;
  }

  const datasetKey = props.mode === "dataset" ? props.dataset : selectedDataset;
  const dataset = PROTOTYPE_DATASETS[datasetKey];
  const options: readonly AlignmentOption[] =
    props.mode === "dataset" ? props.options : ["column", "inline", "stacked"];

  return (
    <div className="flex max-w-6xl flex-col gap-5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-foreground text-base font-bold">
            {dataset.title}
          </h2>
          <p className="text-muted-foreground text-xs">{dataset.subtitle}</p>
        </div>
        <DensityToggle density={density} onChange={setDensity} />
      </div>

      {props.mode === "comparison" && (
        <div
          role="tablist"
          aria-label="Dataset"
          className="flex flex-wrap items-center gap-1.5"
        >
          {DATASET_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={selectedDataset === tab.key}
              onClick={() => setSelectedDataset(tab.key)}
              className={cn(
                "rounded-md border px-3 py-1.5 text-xs transition-colors",
                selectedDataset === tab.key
                  ? "border-foreground bg-foreground text-background font-bold"
                  : "border-border bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-5">
        {options.map((alignment) => (
          <PrototypeTable
            key={alignment}
            rows={dataset.rows}
            alignment={alignment}
            density={density}
          />
        ))}
      </div>
    </div>
  );
}
