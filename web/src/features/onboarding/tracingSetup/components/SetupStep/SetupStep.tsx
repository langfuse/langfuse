import type { ComponentProps, ReactNode } from "react";

import { Stepper } from "@/src/components/design-system/Stepper/Stepper";

type SetupStepProps = {
  number: number;
  title: string;
  /** A line under the title. */
  description?: ComponentProps<typeof Stepper>["description"];
  /** A done step swaps its number for a check and stays open. */
  isDone: boolean;
  /** Left out for a step that only says what happens next. */
  children?: ReactNode;
};

/** One setup step: always open, its number a check once done. */
export function SetupStep({
  number,
  title,
  description,
  isDone,
  children,
}: SetupStepProps) {
  return (
    <Stepper
      number={number}
      title={title}
      description={description}
      status={isDone ? "complete" : "current"}
      isCollapsible={false}
      headingLevel={3}
      size="md"
    >
      {children ? <div className="pt-3">{children}</div> : null}
    </Stepper>
  );
}
