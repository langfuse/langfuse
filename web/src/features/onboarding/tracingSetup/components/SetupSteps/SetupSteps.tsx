import { Check } from "@langfuse/icons";

import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { cn } from "@/src/utils/tailwind";
import { SETUP_STEP_LABELS } from "../../constants/setupSteps";

type SetupStepsProps =
  | { isLoading: true }
  | {
      isLoading: false;
      /** 1 while choosing what to trace, 2 while setting up; once set up, the third step says it waits for the first trace. */
      current: 1 | 2;
      /** Set once a target is picked: step 1 becomes a button back to the choice. */
      onBack?: () => void;
    };

/** Three quiet steps to a first trace; the last one carries the still "waiting" status. While loading, the same strip in grey. */
export function SetupSteps(props: SetupStepsProps) {
  return (
    <ol
      aria-label={props.isLoading ? undefined : "Your first trace"}
      aria-hidden={props.isLoading}
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:gap-x-0"
    >
      {SETUP_STEP_LABELS.map((label, index) => {
        if (props.isLoading) {
          return (
            <li key={label} className="flex items-center">
              {index > 0 ? (
                <span className="bg-border mx-1.5 hidden h-px w-3 sm:block" />
              ) : null}
              <span className="inline-flex h-7 items-center gap-1.5 text-xs">
                <span className="bg-skeleton size-5 rounded-sm" />
                <SkeletonText text={label} />
              </span>
            </li>
          );
        }
        const { current, onBack } = props;
        const number = index + 1;
        const isDone = number < current;
        const isCurrent = number === current;
        const isWaiting = number === 3;
        const isAwaitingTrace = isWaiting && current === 2;
        const waitingDot = (
          <span aria-hidden="true" className="grid size-5 place-items-center">
            <span
              className={cn(
                "bg-border size-2 rounded-full",
                isAwaitingTrace && "bg-dark-yellow motion-safe:animate-pulse",
              )}
            />
          </span>
        );
        const stepClassName = cn(
          "text-muted-foreground inline-flex h-7 items-center gap-1.5 text-xs",
          (isDone || isCurrent) && "text-foreground",
        );
        const numberSquare = (
          <span
            className={cn(
              "bg-muted grid size-5 place-items-center rounded-sm text-xs font-bold",
              (isCurrent || isDone) && "bg-primary text-primary-foreground",
            )}
          >
            {isDone ? <Check size="sm" aria-label="Done" /> : number}
          </span>
        );
        return (
          <li key={label} className="flex items-center">
            {index > 0 ? (
              <span
                aria-hidden="true"
                className={cn(
                  // on narrow screens the steps wrap, and a line would dangle at the start of a row
                  "mx-1.5 hidden h-px w-3 sm:block",
                  isDone || isCurrent ? "bg-foreground/40" : "bg-border",
                )}
              />
            ) : null}
            {number === 1 && onBack ? (
              <button
                type="button"
                onClick={onBack}
                className={cn(
                  stepClassName,
                  "focus-visible:ring-ring rounded-sm hover:underline focus-visible:ring-2 focus-visible:outline-none",
                )}
              >
                {numberSquare}
                {label}
              </button>
            ) : (
              <span
                aria-current={isCurrent ? "step" : undefined}
                className={stepClassName}
              >
                {isWaiting ? waitingDot : numberSquare}
                {isWaiting ? (
                  // Both labels share one cell, so the strip keeps its width and the title beside it never re-wraps.
                  <span className="grid">
                    <span
                      role={isAwaitingTrace ? "status" : undefined}
                      className={cn(
                        "col-start-1 row-start-1",
                        !isAwaitingTrace && "invisible",
                      )}
                    >
                      Waiting…<span className="sr-only"> for first trace</span>
                    </span>
                    <span
                      className={cn(
                        "col-start-1 row-start-1",
                        isAwaitingTrace && "invisible",
                      )}
                    >
                      {label}
                    </span>
                  </span>
                ) : (
                  label
                )}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
