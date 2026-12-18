import { cn } from "@/src/utils/tailwind";
import { MarkdownView } from "@/src/components/ui/MarkdownView";
import { DataCardActionBar } from "@/src/components/design-system/DataCardActionBar/DataCardActionBar";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";

export function DashboardMarkdown({
  title,
  content,
  actions,
  fillContainer = false,
}: {
  title: string;
  content: string;
  actions?: DataCardActions;
  fillContainer?: boolean;
}) {
  return (
    <section
      className={cn(
        "ph-no-capture bg-background text-card-foreground group relative rounded-lg border px-4 pt-3 pb-4",
        fillContainer && "flex h-full min-h-0 flex-col overflow-hidden",
      )}
      aria-label={title || "Markdown"}
    >
      {actions && (
        <div className="absolute top-3 right-4 z-1">
          <DataCardActionBar noCapture actions={actions} />
        </div>
      )}
      {title && (
        <h2
          data-card-drag-handle={actions?.draggable ? "" : undefined}
          className={cn(
            "mb-1.5 min-w-0 shrink-0 text-lg font-bold",
            actions?.draggable && "lg:cursor-grab lg:active:cursor-grabbing",
          )}
        >
          {title}
        </h2>
      )}
      <div
        className={cn(fillContainer && "min-h-0 flex-1 overflow-auto")}
        tabIndex={fillContainer ? 0 : undefined}
        role={fillContainer ? "region" : undefined}
        aria-label={fillContainer ? "Markdown content" : undefined}
      >
        {content.trim() ? (
          <MarkdownView
            markdown={content}
            variant="muted"
            className="p-0"
            taskLists="text"
          />
        ) : (
          <p className="text-muted-foreground text-sm">No content.</p>
        )}
      </div>
    </section>
  );
}
