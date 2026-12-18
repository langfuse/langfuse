import { useState } from "react";
import { TRPCClientError } from "@trpc/client";
import { EvalTargetObject } from "@langfuse/shared";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { PopoverController } from "@/src/components/ui/popover";
import { selectTriggerButtonClassName } from "@/src/components/ui/select";
import { api } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";

const IDLE_SECONDS_MIN = 60;
// Mirrors the server bounds, which live in a server-only module.
const IDLE_TIME_BY_TARGET = {
  [EvalTargetObject.TRACE_TRANSCRIPT]: {
    noun: "trace",
    setting: "traceIdleMs",
    maxSeconds: 3_600,
  },
  [EvalTargetObject.SESSION_TRANSCRIPT]: {
    noun: "session",
    setting: "sessionIdleMs",
    maxSeconds: 7_140,
  },
} as const;

function secondsLabel(idleMs: number | null | undefined) {
  if (idleMs == null) return "";
  return String(Math.round(idleMs / 1000));
}

function formatProjectIdleTime(idleMs: number | null | undefined) {
  if (idleMs == null) return "Default";
  const seconds = Math.round(idleMs / 1000);
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}

/**
 * How long a trace or session must be quiet before this project evaluates it.
 * A blank value is the deployment default; this app does not know that default.
 */
export function RuleIdleTime({
  projectId,
  targetObject,
}: {
  projectId: string;
  targetObject:
    | typeof EvalTargetObject.TRACE_TRANSCRIPT
    | typeof EvalTargetObject.SESSION_TRANSCRIPT;
}) {
  const { noun, setting, maxSeconds } = IDLE_TIME_BY_TARGET[targetObject];
  const utils = api.useUtils();
  const settings = api.evalsV2.rules.tracingReadinessSettings.useQuery({
    projectId,
  });
  const saveTraceIdleTime =
    api.evalsV2.rules.saveTracingReadinessSettings.useMutation();
  const saveSessionIdleTime =
    api.evalsV2.rules.saveSessionIdleTime.useMutation();
  const savePending =
    saveTraceIdleTime.isPending || saveSessionIdleTime.isPending;
  const projectSeconds = secondsLabel(settings.data?.[setting]);
  const [draft, setDraft] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const idleSeconds = draft ?? projectSeconds;

  const commit = async () => {
    if (idleSeconds === projectSeconds) {
      setDraft(null);
      setNote(null);
      return;
    }
    const seconds = Number(idleSeconds);
    if (
      !Number.isInteger(seconds) ||
      seconds < IDLE_SECONDS_MIN ||
      seconds > maxSeconds
    ) {
      setNote(
        `Wait between ${IDLE_SECONDS_MIN} and ${maxSeconds.toLocaleString("en-US")} seconds.`,
      );
      return;
    }
    setNote(null);
    try {
      const idleMs = seconds * 1000;
      const saved =
        targetObject === EvalTargetObject.SESSION_TRANSCRIPT
          ? await saveSessionIdleTime.mutateAsync({
              projectId,
              sessionIdleMs: idleMs,
            })
          : await saveTraceIdleTime.mutateAsync({
              projectId,
              traceIdleMs: idleMs,
            });
      utils.evalsV2.rules.tracingReadinessSettings.setData(
        { projectId },
        saved,
      );
      setDraft(null);
      await utils.evalsV2.rules.tracingReadinessSettings.invalidate({
        projectId,
      });
      utils.evalsV2.rules.tracingReadinessSettings.setData(
        { projectId },
        saved,
      );
    } catch (error) {
      setDraft(null);
      setNote(
        error instanceof TRPCClientError
          ? error.message
          : "Could not save the idle time.",
      );
    }
  };

  const shown = settings.isPending
    ? "…"
    : formatProjectIdleTime(settings.data?.[setting]);

  return (
    <section className="mt-2 flex max-w-xl flex-col gap-2">
      <div>
        <h3 className="text-sm font-bold">Idle time</h3>
        <p className="text-muted-foreground text-sm">
          How long to wait after the last observation arrives before evaluating
          the {noun}.
        </p>
      </div>
      <PopoverController
        align="start"
        contentClassName="w-80"
        disabled={settings.isPending}
        modal={false}
        renderContent={() => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <div className="w-24 shrink-0">
                <Input
                  aria-label="Project-level idle time in seconds"
                  type="number"
                  inputMode="numeric"
                  min={IDLE_SECONDS_MIN}
                  max={maxSeconds}
                  value={idleSeconds}
                  disabled={savePending}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setNote(null);
                  }}
                  onBlur={() => {
                    commit().catch(() => undefined);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.currentTarget.blur();
                  }}
                />
              </div>
              <p className="text-muted-foreground text-sm">
                seconds to wait after the last observation.
              </p>
            </div>
            {note ? (
              <p className="text-muted-foreground text-xs">{note}</p>
            ) : null}
          </div>
        )}
      >
        {({ Trigger }) => (
          <Trigger asChild>
            <button
              type="button"
              disabled={settings.isPending}
              aria-label="Project-level idle time"
              className={cn(
                selectTriggerButtonClassName,
                "h-auto min-h-7 w-auto max-w-full min-w-0 justify-start",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate" title={shown}>
                  {shown}
                </span>
                <Badge color="filled" text="Project-level idle time" />
              </span>
              <DropdownIndicator />
            </button>
          </Trigger>
        )}
      </PopoverController>
    </section>
  );
}
