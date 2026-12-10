import { Check } from "@langfuse/icons";

import { cn } from "@/src/utils/tailwind";

const STEPS = ["Way in", "Set up", "First trace"] as const;

type SetupStepsProps = {
  /** 1 while picking a way in, 2 while setting up; once set up, the third step says it waits for the first trace. */
  current: 1 | 2;
};

/** Three quiet steps to a first trace; the last one carries the still "waiting" status. */
export function SetupSteps({ current }: SetupStepsProps) {
  return (
    <ol
      aria-label="Your first trace"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:gap-x-0"
    >
      {STEPS.map((label, index) => {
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
                  "mx-2.5 hidden h-px w-6 sm:block",
                  isDone || isCurrent ? "bg-foreground/40" : "bg-border",
                )}
              />
            ) : null}
            <span
              aria-current={isCurrent ? "step" : undefined}
              className={cn(
                "text-muted-foreground inline-flex h-7 items-center gap-1.5 text-xs",
                (isDone || isCurrent) && "text-foreground",
              )}
            >
              {isWaiting ? waitingDot : numberSquare}
              {isAwaitingTrace ? (
                <span role="status">Waiting for first trace</span>
              ) : (
                label
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
