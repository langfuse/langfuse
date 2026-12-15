import { type ReactNode } from "react";

/** A white box on the grey details page: the card's border and radius, no shadow. */
export function AgentPanel({
  children,
  fill = false,
  pane = false,
}: {
  children: ReactNode;
  /** Take the height left over in a column, for a box that reaches the page's end. */
  fill?: boolean;
  /** On a wide page the box is a side pane: no frame of its own, its column draws the edge. */
  pane?: boolean;
}) {
  return (
    <div
      className={
        "bg-background overflow-hidden rounded-lg border" +
        (fill ? " flex flex-1 flex-col" : "") +
        (pane ? " @5xl:rounded-none @5xl:border-0" : "")
      }
    >
      {children}
    </div>
  );
}
