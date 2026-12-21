import { Sparkles } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { cn } from "@/src/utils/tailwind";
import { assertUnreachable } from "@/src/utils/types";

export const DEFAULT_NEW_REPORT_PROMPT =
  "Create a report summarizing the most notable trends, latency changes, and error patterns in my recent traces over the past 7 days, with supporting charts and linked trace examples.";

export type ReportOverviewHaloCta =
  | { status: "ready"; onPrefill: (prompt: string) => void }
  | { status: "unavailable"; reason: string };

type ReportEmptyStateProps = {
  haloCta: ReportOverviewHaloCta;
};

export function ReportEmptyState({ haloCta }: ReportEmptyStateProps) {
  return (
    <div className="flex flex-1 flex-col items-center-safe justify-center-safe gap-7 overflow-y-auto px-4 pt-12 pb-24">
      <ReportEmptyIllustration />
      <div className="flex flex-col items-center gap-2 text-center">
        <h2 className="text-3xl leading-tight font-bold tracking-tight text-balance">
          Turn traces into shareable reports
        </h2>
        <p className="text-muted-foreground max-w-100 text-base text-pretty">
          Ask Halo to investigate latency, errors, or quality trends and compile
          live charts, evidence tables, and findings into a report.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <ReportEmptyHaloAction haloCta={haloCta} />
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

type AccentColor = "violet" | "blue" | "amber";

const CHART_BARS: readonly { height: string; color: AccentColor }[] = [
  { height: "h-6", color: "violet" },
  { height: "h-10", color: "blue" },
  { height: "h-7", color: "violet" },
  { height: "h-14", color: "amber" },
  { height: "h-9", color: "blue" },
];

const CALLOUT_SLIPS: readonly {
  text: string;
  color: AccentColor;
  position: string;
}[] = [
  {
    text: "p95 latency +34%",
    color: "amber",
    position: "top-6 left-4 -rotate-6",
  },
  {
    text: "12 traces linked",
    color: "violet",
    position: "top-2 right-5 rotate-4",
  },
  {
    text: "Shared with project",
    color: "blue",
    position: "bottom-3 right-3 -rotate-3",
  },
];

function categoryColor(color: AccentColor) {
  return `var(--category-${color}-highlight)`;
}

function softBarColor(color: AccentColor) {
  return `color-mix(in oklch, ${categoryColor(color)} 78%, hsl(var(--background)))`;
}

/** Decorative stacked report document with chart bars and floating callout slips. */
function ReportEmptyIllustration() {
  return (
    <div
      aria-hidden="true"
      className="relative h-62.5 w-110 max-w-full shrink-0"
    >
      {/* Back document sheet for subtle depth */}
      <div className="bg-muted/40 absolute top-14 left-18 h-45 w-76 -rotate-3 rounded-lg border shadow-xs" />

      {/* Front report document card */}
      <div className="bg-background absolute top-15 left-15 z-10 flex h-45 w-80 flex-col justify-between rounded-lg border p-4 shadow-md">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold tracking-tight">
              Weekly quality review
            </span>
            <span className="bg-muted text-muted-foreground rounded-sm px-1.5 py-0.5 font-mono text-[10px]">
              3 docs
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="bg-foreground/15 block h-1.5 w-52 rounded-full" />
            <span className="bg-foreground/10 block h-1.5 w-36 rounded-full" />
          </div>
        </div>

        {/* Mini live chart preview */}
        <div className="bg-muted/30 flex items-end justify-between gap-2 rounded-md border px-3 pt-3 pb-2">
          {CHART_BARS.map((bar, index) => (
            <span
              key={index}
              className={cn("w-full rounded-t-xs", bar.height)}
              style={{ backgroundColor: softBarColor(bar.color) }}
            />
          ))}
        </div>

        {/* Mini evidence rows */}
        <div className="flex items-center justify-between gap-3">
          <span className="bg-foreground/12 block h-1.5 w-28 rounded-full" />
          <span className="bg-foreground/10 block h-1.5 w-16 rounded-full" />
        </div>
      </div>

      {/* Floating callout slips */}
      {CALLOUT_SLIPS.map((slip) => (
        <div
          key={slip.text}
          className={cn(
            "bg-background absolute z-20 flex items-center gap-1.75 rounded-lg border px-2.5 py-1.75 text-xs whitespace-nowrap shadow-md",
            slip.position,
          )}
        >
          <span
            className="size-1.75 shrink-0 rounded-full"
            style={{ backgroundColor: categoryColor(slip.color) }}
          />
          {slip.text}
        </div>
      ))}
    </div>
  );
}
