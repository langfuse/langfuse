import type { EvalTargetObject } from "@langfuse/shared";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { PopoverController } from "@/src/components/ui/popover";
import { selectTriggerButtonClassName } from "@/src/components/ui/select";
import {
  RULE_IDLE_SECONDS_MIN,
  RULE_IDLE_TIME,
} from "@/src/features/evals/v2/constants/ruleIdleTime";
import { findIdleTimeError } from "@/src/features/evals/v2/stores/createRuleSetupStore";
import { useRuleSetupStore } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";
import { api } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";

function formatIdleSeconds(idleSeconds: string) {
  if (idleSeconds === "") return "Default";
  const seconds = Number(idleSeconds);
  if (seconds > 0 && seconds % 60 === 0) return `${seconds / 60} min`;
  return `${idleSeconds} s`;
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
  const { label, noun, setting, maxSeconds } = RULE_IDLE_TIME[targetObject];
  const settings = api.evalsV2.rules.tracingReadinessSettings.useQuery({
    projectId,
  });
  const idleMs = settings.data?.[setting];
  const projectSeconds =
    idleMs == null ? "" : String(Math.round(idleMs / 1000));
  const idleSeconds =
    useRuleSetupStore((state) => state.idleSeconds) ?? projectSeconds;
  const setIdleSeconds = useRuleSetupStore(
    (state) => state.actions.setIdleSeconds,
  );
  const error = useRuleSetupStore(findIdleTimeError);

  const shown = settings.isPending ? "…" : formatIdleSeconds(idleSeconds);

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
        renderContent={({ closePopover }) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <div className="w-24 shrink-0">
                <Input
                  aria-label={`${label} in seconds`}
                  type="number"
                  inputMode="numeric"
                  min={RULE_IDLE_SECONDS_MIN}
                  max={maxSeconds}
                  value={idleSeconds}
                  onChange={(event) => {
                    const { value, validity } = event.target;
                    // An unparsable entry also reads as "", which would clear.
                    if (validity.badInput) return;
                    setIdleSeconds(value === projectSeconds ? null : value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") closePopover();
                  }}
                />
              </div>
              <p className="text-muted-foreground text-sm">
                seconds to wait after the last observation.
              </p>
            </div>
            {error ? (
              <p className="text-muted-foreground text-xs">{error}</p>
            ) : null}
          </div>
        )}
      >
        {({ Trigger }) => (
          <Trigger asChild>
            <button
              type="button"
              disabled={settings.isPending}
              aria-label={label}
              className={cn(
                selectTriggerButtonClassName,
                "h-auto min-h-7 w-auto max-w-full min-w-0 justify-start",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate" title={shown}>
                  {shown}
                </span>
                <Badge color="filled" text={label} />
              </span>
              <DropdownIndicator />
            </button>
          </Trigger>
        )}
      </PopoverController>
    </section>
  );
}
