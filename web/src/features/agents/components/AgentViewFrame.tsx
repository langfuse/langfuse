import { type ReactNode } from "react";
import { Card } from "@/src/components/design-system/Card/Card";
import { AgentViewSwitch, type AgentViewSwitchProps } from "./AgentViewSwitch";

/** The card every view of the agents sits in: title, status line and switches, then the view. */
export function AgentViewFrame({
  status,
  switches,
  fill = false,
  children,
}: {
  status: string;
  /** The switches at the right of the header. */
  switches: AgentViewSwitchProps[];
  /** Stretches the card to the height of a sized parent; the view takes what is left. */
  fill?: boolean;
  children: ReactNode;
}) {
  return (
    <Card layout={fill ? "fill" : "default"}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-base font-bold">Agents</h2>
          <p role="status" className="text-muted-foreground text-xs">
            {status}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {switches.map((item) => (
            <AgentViewSwitch key={item.label} {...item} />
          ))}
        </div>
      </div>
      {/* Holds the fan out chart with its padding, so every view takes the same room. */}
      <div
        className={
          fill
            ? "relative flex min-h-0 flex-1 basis-163 flex-col"
            : "flex min-h-163 flex-col"
        }
      >
        {children}
      </div>
    </Card>
  );
}
