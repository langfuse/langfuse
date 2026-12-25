import { Sparkles } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { assertUnreachable } from "@/src/utils/types";

const DEFAULT_NEW_REPORT_PROMPT =
  "Create a report summarizing the most notable trends, latency changes, and error patterns in my recent traces over the past 7 days, with supporting charts and linked trace examples.";

type CategoryAccent = "violet" | "blue" | "amber";

function categoryColor(color: CategoryAccent) {
  return `var(--category-${color}-highlight)`;
}

function categorySurface(color: CategoryAccent) {
  return `color-mix(in oklch, var(--category-${color}-highlight) 72%, hsl(var(--background)))`;
}

export type ReportOverviewHaloCta =
  | { status: "ready"; onPrefill: (prompt: string) => void }
  | { status: "unavailable"; reason: string };

type ReportEmptyStateProps = {
  haloCta: ReportOverviewHaloCta;
};

export function ReportEmptyState({ haloCta }: ReportEmptyStateProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center-safe justify-center-safe gap-7 overflow-y-auto px-4 py-12">
      <ReportCardsFanIllustration />
      <div className="flex flex-col items-center gap-2 text-center">
        <h2 className="text-foreground text-3xl leading-tight font-bold tracking-tight text-balance">
          No reports yet
        </h2>
        <p className="text-muted-foreground max-w-100 text-base text-pretty">
          Ask Halo to analyze your traces and compile findings, live charts, and
          evidence tables into a shareable report.
        </p>
      </div>
      <ReportEmptyHaloAction haloCta={haloCta} />
    </div>
  );
}

const LEFT_CARD_BARS = [
  { height: "35%", color: "blue" },
  { height: "68%", color: "blue" },
  { height: "52%", color: "violet" },
  { height: "86%", color: "blue" },
] as const;

const CENTER_CARD_BARS = [
  { height: "32%", color: "violet" },
  { height: "56%", color: "blue" },
  { height: "42%", color: "violet" },
  { height: "88%", color: "amber" },
  { height: "48%", color: "blue" },
] as const;

const RIGHT_CARD_TRACES = [
  { id: "trace_91a", color: "amber" },
  { id: "trace_44c", color: "violet" },
  { id: "trace_7b2", color: "blue" },
] as const;

function ReportCardsFanIllustration() {
  return (
    <div
      aria-hidden="true"
      className="flex max-w-full shrink-0 items-center justify-center overflow-x-clip px-2 py-4"
    >
      <div className="bg-background border-border -mr-2.5 w-42 shrink-0 -rotate-5 rounded-xl border p-3.5 shadow-sm sm:w-48">
        <div className="text-foreground text-[11px] font-bold whitespace-nowrap">
          Weekly quality review
        </div>
        <div className="mt-2 space-y-1">
          <div className="bg-muted-foreground/20 h-1.5 w-4/5 rounded-full" />
          <div className="bg-muted-foreground/15 h-1.5 w-3/5 rounded-full" />
        </div>
        <div className="bg-muted/40 border-border/60 mt-3 flex h-14 items-end gap-1.5 rounded-lg border px-2 py-1.5">
          {LEFT_CARD_BARS.map((bar, index) => (
            <span
              key={index}
              className="flex-1 rounded-xs"
              style={{
                height: bar.height,
                backgroundColor: categorySurface(bar.color),
              }}
            />
          ))}
        </div>
        <div className="text-muted-foreground mt-2.5 text-[10px]">Private</div>
      </div>

      <div className="bg-background border-border relative z-10 w-50 shrink-0 rounded-xl border p-4 shadow-md sm:w-56">
        <div className="flex items-center justify-between gap-2">
          <span className="text-foreground text-xs font-bold whitespace-nowrap">
            EU latency regression
          </span>
          <span className="bg-muted text-muted-foreground shrink-0 rounded px-1.5 py-0.5 text-[10px]">
            4 docs
          </span>
        </div>
        <p className="text-muted-foreground mt-1.5 text-[10px] leading-relaxed">
          p95 latency rose 34% after the reranker rollout on EU traffic.
        </p>
        <div className="bg-muted/40 border-border/60 mt-3 flex h-16 items-end gap-1.5 rounded-lg border px-2 py-1.5">
          {CENTER_CARD_BARS.map((bar, index) => (
            <span
              key={index}
              className="flex-1 rounded-xs"
              style={{
                height: bar.height,
                backgroundColor: categorySurface(bar.color),
              }}
            />
          ))}
        </div>
        <div className="mt-3 flex items-center justify-between text-[10px]">
          <span className="text-muted-foreground">Edited just now</span>
          <span className="bg-muted text-foreground rounded px-1.5 py-0.5">
            Project
          </span>
        </div>
      </div>

      <div className="bg-background border-border -ml-2.5 w-42 shrink-0 rotate-5 rounded-xl border p-3.5 shadow-sm sm:w-48">
        <div className="text-foreground text-[11px] font-bold whitespace-nowrap">
          Hallucination audit
        </div>
        <div className="mt-2 space-y-1">
          <div className="bg-muted-foreground/20 h-1.5 w-3/4 rounded-full" />
          <div className="bg-muted-foreground/15 h-1.5 w-1/2 rounded-full" />
        </div>
        <div className="bg-muted/40 border-border/60 mt-3 space-y-1.5 rounded-lg border px-2 py-2">
          {RIGHT_CARD_TRACES.map((row) => (
            <div
              key={row.id}
              className="flex items-center justify-between text-[10px]"
            >
              <span className="text-muted-foreground font-mono">{row.id}</span>
              <span
                className="size-1.5 rounded-full"
                style={{ backgroundColor: categoryColor(row.color) }}
              />
            </div>
          ))}
        </div>
        <div className="text-muted-foreground mt-2.5 text-[10px]">
          2 docs · Project
        </div>
      </div>
    </div>
  );
}

function ReportEmptyHaloAction({
  haloCta,
}: {
  haloCta: ReportOverviewHaloCta;
}) {
  if (haloCta.status === "ready") {
    return (
      <Button
        text="Create report with Halo"
        icon={Sparkles}
        onClick={() => haloCta.onPrefill(DEFAULT_NEW_REPORT_PROMPT)}
      />
    );
  }
  if (haloCta.status === "unavailable") {
    return (
      <DisabledActionTooltip label={haloCta.reason}>
        <Button text="Create report with Halo" icon={Sparkles} disabled />
      </DisabledActionTooltip>
    );
  }
  return assertUnreachable(haloCta);
}
