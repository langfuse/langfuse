import * as DialogPrimitive from "@radix-ui/react-dialog";
import { type ComponentProps, type ReactNode, useState } from "react";
import { BarChart3, FileText, type IconComponent } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { ChartTypeIllustration } from "@/src/features/widgets/components/ChartTypeIllustration";

type AddWidgetOption = {
  id: string;
  name: string;
  description: string;
  /** Keys into ChartTypeIllustration. */
  illustration: string;
  disabled?: boolean;
};

type AddWidgetTab = "home-cards" | "project";

const optionClassName =
  "hover:bg-accent/50 focus-visible:ring-ring rounded-lg border text-left focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset";

function Tile({
  icon: Icon,
  label,
  onClick,
}: {
  icon: IconComponent;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${optionClassName} flex h-13 items-center gap-2.5 px-3 font-medium`}
    >
      <span className="bg-muted text-foreground-secondary flex size-7 shrink-0 items-center justify-center rounded-md">
        <Icon aria-hidden />
      </span>
      {label}
    </button>
  );
}

function OptionGrid({
  options,
  query,
  onSelect,
}: {
  options: AddWidgetOption[] | undefined;
  query: string;
  onSelect: (id: string) => void;
}) {
  const needle = query.trim().toLowerCase();
  const visible = (options ?? []).filter(
    (option) =>
      !needle ||
      option.name.toLowerCase().includes(needle) ||
      option.description.toLowerCase().includes(needle),
  );
  return (
    <div className="mt-3 grid h-100 grid-cols-2 content-start gap-2 overflow-y-auto md:grid-cols-3">
      {visible.map((option) => (
        <button
          key={option.id}
          type="button"
          disabled={option.disabled}
          onClick={() => onSelect(option.id)}
          className={`${optionClassName} flex flex-col gap-1.5 p-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent`}
        >
          <span className="bg-muted flex h-14 items-center justify-center rounded-md">
            <ChartTypeIllustration
              type={
                option.illustration as ComponentProps<
                  typeof ChartTypeIllustration
                >["type"]
              }
              className="h-11 w-16"
            />
          </span>
          <span className="font-medium">{option.name}</span>
          <span className="text-muted-foreground line-clamp-2 min-h-9 text-xs">
            {option.description}
          </span>
        </button>
      ))}
    </div>
  );
}

type AddWidgetContentProps = {
  /** The Halo prompt field, when the assistant is available. */
  composer?: ReactNode;
  onNewChart: () => void;
  onMarkdown?: () => void;
  /** Undefined while the lists are loading. */
  templates: AddWidgetOption[] | undefined;
  widgets: AddWidgetOption[] | undefined;
  error?: string;
  onSelectTemplate: (id: string) => void;
  onSelectWidget: (id: string) => void;
  onTabChange: (tab: AddWidgetTab) => void;
};

export function AddWidgetDialog({
  open,
  onOpenChange,
  ...content
}: AddWidgetContentProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <Dialog title="Add widget" size="lg" noCapture>
        <AddWidgetContent {...content} />
        <div className="flex shrink-0 justify-end p-4">
          <Button
            variant="outline"
            text="Cancel"
            onClick={() => onOpenChange(false)}
          />
        </div>
      </Dialog>
    </DialogPrimitive.Root>
  );
}

/** Mounted with the open dialog, so the tab and search start fresh each time. */
function AddWidgetContent({
  composer,
  onNewChart,
  onMarkdown,
  templates,
  widgets,
  error,
  onSelectTemplate,
  onSelectWidget,
  onTabChange,
}: AddWidgetContentProps) {
  const [tab, setTab] = useState<AddWidgetTab>("home-cards");
  const [query, setQuery] = useState("");
  return (
    <Dialog.Body separators="both">
      <div className="flex flex-col gap-3">
        {composer}
        <div
          className={`grid gap-2 ${onMarkdown ? "grid-cols-2" : "grid-cols-1"}`}
        >
          <Tile icon={BarChart3} label="New chart" onClick={onNewChart} />
          {onMarkdown && (
            <Tile icon={FileText} label="Markdown" onClick={onMarkdown} />
          )}
        </div>
        <Tabs
          value={tab}
          onValueChange={(value) => {
            const next = value as AddWidgetTab;
            setTab(next);
            onTabChange(next);
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <Tabs.List variant="inset" size="md" aria-label="Widget lists">
              <Tabs.Trigger
                value="home-cards"
                label="Templates"
                count={templates?.length}
              />
              <Tabs.Trigger
                value="project"
                label="Your widgets"
                count={widgets?.length}
              />
            </Tabs.List>
            <div className="w-56 shrink-0">
              <SearchInput
                value={query}
                onChange={setQuery}
                onSubmit={setQuery}
                placeholder="Search"
              />
            </div>
          </div>
          <Tabs.Content value="home-cards">
            <OptionGrid
              options={templates}
              query={query}
              onSelect={onSelectTemplate}
            />
          </Tabs.Content>
          <Tabs.Content value="project">
            {error ? (
              <p className="text-destructive mt-3 h-100" role="alert">
                {error}
              </p>
            ) : (
              <OptionGrid
                options={widgets}
                query={query}
                onSelect={onSelectWidget}
              />
            )}
          </Tabs.Content>
        </Tabs>
      </div>
    </Dialog.Body>
  );
}
