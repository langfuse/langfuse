import { type ReactNode } from "react";

/** A white box on the grey details page: the card's border and radius, no shadow. */
export function AgentPanel({ children }: { children: ReactNode }) {
  return (
    <div className="bg-background overflow-hidden rounded-lg border">
      {children}
    </div>
  );
}
