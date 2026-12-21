import { Clock, Plus, ScrollText, Sparkles } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";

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
      <HaloAutomationsPipelineIllustration />
      <div className="flex flex-col items-center gap-2 text-center">
        <h2 className="text-3xl leading-tight font-bold tracking-tight text-balance">
          Automate recurring Halo tasks
        </h2>
        <p className="text-muted-foreground max-w-105 text-base text-pretty">
          Schedule Halo to run on your cadence to generate reports, track
          changes, and surface key updates across your project.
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

function PipelineConnector() {
  return (
    <svg
      width="28"
      height="16"
      viewBox="0 0 28 16"
      className="text-muted-foreground/60 hidden shrink-0 sm:block"
      aria-hidden="true"
    >
      <line
        x1="0"
        y1="8"
        x2="21"
        y2="8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeDasharray="3 3"
      />
      <path
        d="M18 4L23 8L18 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function HaloAutomationsPipelineIllustration() {
  return (
    <div
      aria-hidden="true"
      className="flex w-full max-w-145 flex-col items-center gap-3 text-left"
    >
      <div className="bg-card text-muted-foreground inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs shadow-sm">
        <span
          className="size-1.75 rounded-full"
          style={{
            backgroundColor: "var(--category-emerald-highlight, #10b981)",
          }}
        />
        <span>Runs automatically on your schedule</span>
      </div>

      <div className="flex w-full flex-col items-center justify-center gap-2 sm:flex-row">
        <div className="bg-card flex w-full max-w-60 shrink-0 flex-col gap-2.5 rounded-lg border p-3.5 shadow-md sm:w-42">
          <div className="flex items-center justify-between">
            <span
              className="flex size-7 items-center justify-center rounded-md border"
              style={{
                backgroundColor:
                  "color-mix(in oklch, var(--category-blue-highlight) 14%, transparent)",
                borderColor:
                  "color-mix(in oklch, var(--category-blue-highlight) 35%, transparent)",
              }}
            >
              <Clock size="sm" color="default" />
            </span>
            <span className="text-muted-foreground font-mono text-[10px] tracking-wider uppercase">
              Trigger
            </span>
          </div>
          <div>
            <div className="text-xs font-bold">Daily at 09:00</div>
            <div className="text-muted-foreground mt-0.5 font-mono text-[11px]">
              0 9 * * *
            </div>
          </div>
        </div>

        <PipelineConnector />

        <div
          className="bg-card flex w-full max-w-60 shrink-0 flex-col gap-2.5 rounded-lg border p-3.5 shadow-md sm:w-44"
          style={{
            borderColor:
              "color-mix(in oklch, var(--category-violet-highlight) 45%, hsl(var(--border)))",
          }}
        >
          <div className="flex items-center justify-between">
            <span
              className="flex size-7 items-center justify-center rounded-md border"
              style={{
                backgroundColor:
                  "color-mix(in oklch, var(--category-violet-highlight) 16%, transparent)",
                borderColor:
                  "color-mix(in oklch, var(--category-violet-highlight) 40%, transparent)",
              }}
            >
              <Sparkles size="sm" color="default" />
            </span>
            <span className="text-muted-foreground font-mono text-[10px] tracking-wider uppercase">
              Halo
            </span>
          </div>
          <div>
            <div className="text-xs font-bold">Runs your instruction</div>
            <div className="text-muted-foreground mt-0.5 text-[11px]">
              Analyzes project data
            </div>
          </div>
        </div>

        <PipelineConnector />

        <div className="bg-card flex w-full max-w-60 shrink-0 flex-col gap-2.5 rounded-lg border p-3.5 shadow-md sm:w-44">
          <div className="flex items-center justify-between">
            <span
              className="flex size-7 items-center justify-center rounded-md border"
              style={{
                backgroundColor:
                  "color-mix(in oklch, var(--category-amber-highlight) 14%, transparent)",
                borderColor:
                  "color-mix(in oklch, var(--category-amber-highlight) 35%, transparent)",
              }}
            >
              <ScrollText size="sm" color="default" />
            </span>
            <span className="text-muted-foreground font-mono text-[10px] tracking-wider uppercase">
              Output
            </span>
          </div>
          <div>
            <div className="text-xs font-bold">Summary ready</div>
            <div className="text-muted-foreground mt-0.5 text-[11px]">
              Saved to run history
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
