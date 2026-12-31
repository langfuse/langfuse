import { type ReactNode } from "react";

function Root({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-start gap-2">{children}</div>;
}

function Operator({ children }: { children: ReactNode }) {
  return <div className="shrink-0">{children}</div>;
}

function Value({ children }: { children: ReactNode }) {
  return <div className="min-w-28 flex-1">{children}</div>;
}

/**
 * A filter condition's operator and value on one row: the operator at its own
 * width, the value in the rest. The value wraps to its own line when the
 * sidebar is too narrow for both.
 */
export const OperatorValueRow = { Root, Operator, Value };
