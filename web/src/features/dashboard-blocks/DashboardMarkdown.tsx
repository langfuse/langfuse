import { cn } from "@/src/utils/tailwind";
import { MarkdownView } from "@/src/components/ui/MarkdownView";
import { DataCardActionBar } from "@/src/components/design-system/DataCardActionBar/DataCardActionBar";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";

export function DashboardMarkdown({
  title,
  content,
  actions,
  fillContainer = false,
  textBindings,
}: {
  title: string;
  content: string;
  actions?: DataCardActions;
  fillContainer?: boolean;
  textBindings?: Readonly<Record<string, string>>;
}) {
  return (
    <section
      className={cn(
        "ph-no-capture bg-background text-card-foreground group relative rounded-lg border p-4",
        fillContainer && "flex h-full min-h-0 flex-col overflow-hidden",
      )}
      aria-label={title || "Markdown"}
    >
      {actions && (
        <div className="absolute top-4 right-4 z-1">
          <DataCardActionBar noCapture actions={actions} />
        </div>
      )}
      {title && (
        <h2 className="mb-1.5 min-w-0 shrink-0 text-lg font-bold">{title}</h2>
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
            textBindings={textBindings}
            variant="muted"
            className="p-0"
          />
        ) : (
          <p className="text-muted-foreground text-sm">No content.</p>
        )}
      </div>
    </section>
  );
}
