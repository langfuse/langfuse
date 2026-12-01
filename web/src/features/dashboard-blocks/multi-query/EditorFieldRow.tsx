import { type ReactNode } from "react";

/** One labelled row of the widget editor. Labels share a column so the controls line up. */
export function EditorFieldRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-start gap-2 text-sm">
      <span className="text-muted-foreground flex h-8 w-18 shrink-0 items-center">
        {label}
      </span>
      <div className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5">
        {children}
      </div>
    </div>
  );
}
