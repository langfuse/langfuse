import { Plus } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { cn } from "@/src/utils/tailwind";

type HaloAutomationsEmptyStateProps = {
  canManage: boolean;
  onCreate: () => void;
};

export function HaloAutomationsEmptyState({
  canManage,
  onCreate,
}: HaloAutomationsEmptyStateProps) {
  return (
    <div className="flex flex-1 flex-col items-center-safe justify-center-safe gap-7 px-4 py-12 text-center">
      <HaloAutomationsIllustration />
      <div className="flex flex-col items-center gap-2 text-center">
        <h2 className="text-3xl leading-tight font-bold tracking-tight text-balance">
          Automate recurring trace checks
        </h2>
        <p className="text-muted-foreground max-w-100 text-base text-pretty">
          Schedule Halo to inspect traces, summarize regressions, and flag
          anomalies automatically on your cadence.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {canManage ? (
          <Button text="Create automation" icon={Plus} onClick={onCreate} />
        ) : (
          <p className="text-muted-foreground text-sm">
            You need write access to Halo automations to create one.
          </p>
        )}
      </div>
    </div>
  );
}

type AccentColor = "violet" | "blue" | "amber";

const SCHEDULE_LANES = [
  {
    name: "Error digest",
    cadence: "Daily · 09:00",
    runs: 8,
    color: "violet",
  },
  {
    name: "Cost & latency",
    cadence: "Weekly · Mon",
    runs: 6,
    color: "blue",
  },
  {
    name: "Incident watch",
    cadence: "Every 8h",
    runs: 5,
    color: "amber",
  },
] as const;

const FLOATING_RUN_PILLS = [
  {
    text: "Daily error digest · 09:00",
    color: "violet",
    position: "top-7 left-12 -rotate-6",
  },
  {
    text: "p95 latency +18% on /chat",
    color: "blue",
    position: "top-1.5 left-48 rotate-4",
  },
  {
    text: "3 new score regressions",
    color: "amber",
    position: "top-13 left-66 -rotate-3",
  },
] as const;

function categoryColor(color: AccentColor) {
  return `var(--category-${color}-highlight)`;
}

function fadedColor(color: AccentColor, index: number) {
  return `color-mix(in oklch, ${categoryColor(color)} ${100 - index * 9}%, hsl(var(--background)))`;
}

function HaloAutomationsIllustration() {
  return (
    <div
      aria-hidden="true"
      className="relative h-62.5 w-110 shrink-0 text-left"
    >
      <div className="bg-background absolute top-17.5 left-10 z-10 flex h-45 w-90 flex-col justify-end gap-3 rounded-lg border px-5 pt-7 pb-4 shadow-md">
        {SCHEDULE_LANES.map((lane) => (
          <div key={lane.name} className="flex items-center gap-3">
            <div className="w-26 shrink-0">
              <div className="text-xs font-bold whitespace-nowrap">
                {lane.name}
              </div>
              <div className="text-muted-foreground font-mono text-[11px]">
                {lane.cadence}
              </div>
            </div>
            <div className="flex flex-1 items-center gap-1">
              {Array.from({ length: 9 }, (_, index) => {
                const filled = index < lane.runs;
                return (
                  <span
                    key={index}
                    className={cn(
                      "h-3 flex-1 rounded-sm border",
                      filled ? "border-transparent" : "border-dashed",
                    )}
                    style={{
                      backgroundColor: filled
                        ? fadedColor(lane.color, index)
                        : "transparent",
                    }}
                  />
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {FLOATING_RUN_PILLS.map((pill) => (
        <div
          key={pill.text}
          className={cn(
            "bg-background absolute z-20 flex items-center gap-1.75 rounded-lg border px-2.5 py-1.75 text-xs whitespace-nowrap shadow-md",
            pill.position,
          )}
        >
          <span
            className="size-1.75 shrink-0 rounded-full"
            style={{ backgroundColor: categoryColor(pill.color) }}
          />
          {pill.text}
        </div>
      ))}
    </div>
  );
}
