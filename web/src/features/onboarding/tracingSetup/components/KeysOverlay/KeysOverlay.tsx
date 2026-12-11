import type { ReactNode } from "react";

import { cn } from "@/src/utils/tailwind";

type KeysOverlayProps = {
  /** Faded out and out of reach: the keys under it are real now. */
  isHidden: boolean;
  /** What the block is waiting on, and its action. */
  children: ReactNode;
};

/** A veil over a keys block until its keys exist: it blurs the placeholders, holds the message and action, and fades away once the keys are made. */
export function KeysOverlay({ isHidden, children }: KeysOverlayProps) {
  return (
    <div
      aria-hidden={isHidden}
      inert={isHidden}
      className={cn(
        "bg-surface/70 absolute inset-0 grid place-items-center rounded-md p-2 backdrop-blur-[2.5px] motion-safe:transition-opacity motion-safe:duration-200",
        isHidden && "pointer-events-none opacity-0",
      )}
    >
      <div className="flex max-w-full flex-col items-center gap-1.5 text-center">
        {children}
      </div>
    </div>
  );
}
