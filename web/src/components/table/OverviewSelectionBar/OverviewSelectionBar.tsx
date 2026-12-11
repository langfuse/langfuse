/* eslint-disable @repo/no-null-render */
import { X } from "@langfuse/icons";
import { Button } from "@/src/components/ui/button";
import { Layer } from "@/src/components/design-system/Layer/Layer";

export function OverviewSelectionBar({
  selectedCount,
  onClear,
  children,
}: {
  selectedCount: number;
  onClear: () => void;
  children: React.ReactNode;
}) {
  if (selectedCount === 0) return null;

  return (
    <Layer name="panel">
      {/* The full-page assistant replaces the page content, this bar
          included. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-16 flex justify-center in-data-in-app-agent-full-page:hidden">
        <div className="ring-dark-blue/20 dark:border-dark-blue/30 dark:ring-dark-blue/30 bg-background pointer-events-auto flex items-center gap-2 rounded-lg border px-3 py-2 opacity-95 shadow-lg ring-2 backdrop-blur-md dark:shadow-none">
          <span className="text-sm font-bold">{selectedCount} selected</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label="Clear selection"
            onClick={onClear}
          >
            <X size="base" color="default" />
          </Button>
          <div className="bg-border h-5 w-px" />
          <div className="flex items-center gap-2">{children}</div>
        </div>
      </div>
    </Layer>
  );
}
