import { type ReactNode } from "react";

/** A switch in the frame's header, with its label in front. */
export function AgentViewSwitch({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-muted-foreground text-xs">{label}</span>
      {children}
    </div>
  );
}
