import { type ReactNode } from "react";
import { AgentPanel } from "./AgentPanel";

/** One agent: its card is a side pane on the left; numbers with a chart, then its rows, scroll on the right. */
export function AgentDetailLayout({
  card,
  chart,
  children,
}: {
  card: ReactNode;
  chart: ReactNode;
  /** The agent's rows: their switch, search and table. */
  children: ReactNode;
}) {
  return (
    <div className="bg-surface-sunken @container flex min-h-0 flex-1 flex-col">
      <div className="ph-no-capture flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 @5xl:flex-row @5xl:gap-0 @5xl:overflow-hidden @5xl:p-0">
        <div className="@5xl:bg-background @5xl:w-80 @5xl:shrink-0 @5xl:overflow-y-auto @5xl:border-r">
          <div className="flex min-h-full flex-col">{card}</div>
        </div>
        <div className="min-w-0 flex-1 @5xl:overflow-y-auto @5xl:p-4">
          <div className="flex min-h-full flex-col gap-3">
            {chart}
            <AgentPanel fill>
              <div className="flex min-h-96 flex-1 flex-col gap-3 p-4">
                {children}
              </div>
            </AgentPanel>
          </div>
        </div>
      </div>
    </div>
  );
}
