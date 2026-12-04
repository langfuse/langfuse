import { type ReactNode } from "react";
import { cn } from "@/src/utils/tailwind";
import { DataCardActionBar } from "@/src/components/design-system/DataCardActionBar/DataCardActionBar";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { type DataNodeState } from "@/src/features/views/data/useViewData";

export type BlockStatus =
  | { status: "missing" | "waiting" | "loading" | "empty" }
  | { status: "error"; message: string };

/** Why a block cannot show its data yet, or null once it has rows. */
export function nodeStatus(
  node: DataNodeState | undefined,
): BlockStatus | null {
  if (!node) return { status: "missing" };
  if (node.status === "error")
    return { status: "error", message: node.error || `${node.label} failed` };
  if (node.status !== "ready") return { status: node.status };
  if (node.table.rows.length === 0) return { status: "empty" };
  return null;
}

const STATUS_TEXT = {
  missing: "No data connected.",
  waiting: "Waiting for the page parameter.",
  empty: "No rows.",
} as const;

function BlockStatusMessage(props: BlockStatus) {
  if (props.status === "loading")
    return (
      <div className="flex flex-col gap-2" aria-label="Loading">
        {[0, 1, 2].map((index) => (
          <div key={index} className="bg-skeleton h-8 w-full rounded-md" />
        ))}
      </div>
    );
  if (props.status === "error")
    return <p className="text-destructive text-sm">{props.message}</p>;
  return (
    <p className="text-muted-foreground text-sm">{STATUS_TEXT[props.status]}</p>
  );
}

/** Tile chrome for blocks that are not charts, matching the dashboard tiles. */
function BlockFrameRoot({
  title,
  description,
  actions,
  children,
  scroll = true,
}: {
  title: string;
  description?: string;
  actions?: DataCardActions;
  children: ReactNode;
  scroll?: boolean;
}) {
  return (
    <section
      className="bg-background text-card-foreground group relative flex h-full min-h-0 flex-col rounded-lg border p-4 shadow-xs"
      aria-label={title}
    >
      <div className="mb-3 flex min-w-0 shrink-0 items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-base font-bold" title={title}>
            {title}
          </h2>
          {description ? (
            <p
              className="text-muted-foreground truncate text-sm"
              title={description}
            >
              {description}
            </p>
          ) : null}
        </div>
        {actions ? (
          <DataCardActionBar placement="inline" noCapture actions={actions} />
        ) : null}
      </div>
      <div className={cn("min-h-0 flex-1", scroll && "overflow-auto")}>
        {children}
      </div>
    </section>
  );
}

export const BlockFrame = Object.assign(BlockFrameRoot, {
  Status: BlockStatusMessage,
});
