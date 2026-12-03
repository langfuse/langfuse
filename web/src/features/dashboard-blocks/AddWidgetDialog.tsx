import * as DialogPrimitive from "@radix-ui/react-dialog";
import { type ReactNode, useState } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { WidgetTypeIllustration } from "./WidgetTypeIllustration";

type AddWidgetOption = {
  id: string;
  name: string;
  description?: string;
  /** Keys into WidgetTypeIllustration. */
  illustration: string;
  disabled?: boolean;
};

type AddWidgetTab = "home-cards" | "project";

const tileClassName =
  "hover:bg-accent/50 focus-visible:ring-ring flex focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:*:opacity-50";

function matching(options: AddWidgetOption[] | undefined, query: string) {
  const needle = query.trim().toLowerCase();
  return (options ?? []).filter(
    (option) =>
      !needle ||
      option.name.toLowerCase().includes(needle) ||
      option.description?.toLowerCase().includes(needle),
  );
}

/** Every chart type side by side, art above the name. */
function ChartTypeRow({
  options,
  onSelect,
}: {
  options: AddWidgetOption[];
  onSelect: (id: string) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-2 md:auto-cols-fr md:grid-flow-col md:grid-cols-none">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          onClick={() => onSelect(option.id)}
          className={`${tileClassName} flex-col items-center gap-1.5 rounded-lg p-2 text-center`}
        >
          <WidgetTypeIllustration type={option.illustration} />
          <span className="text-xs font-medium">{option.name}</span>
        </button>
      ))}
    </div>
  );
}

/** One row per option, split by hairlines: name, then description in its own column. */
function OptionList({
  options,
  art = false,
  onSelect,
}: {
  options: AddWidgetOption[];
  art?: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="grid content-start divide-y">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          disabled={option.disabled}
          onClick={() => onSelect(option.id)}
          className={`${tileClassName} items-center gap-3 px-3 py-2 text-left`}
        >
          {art && <WidgetTypeIllustration type={option.illustration} />}
          <span className="flex min-w-0 flex-col md:flex-row md:items-baseline md:gap-3">
            <span className="font-medium md:w-72 md:shrink-0">
              {option.name}
            </span>
            {option.description && (
              <span
                className="text-muted-foreground truncate text-xs"
                title={option.description}
              >
                {option.description}
              </span>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}

type AddWidgetContentProps = {
  /** The Halo prompt field, when the assistant is available. */
  composer?: ReactNode;
  chartTypes: AddWidgetOption[];
  /** Undefined while the lists are loading. */
  templates: AddWidgetOption[] | undefined;
  widgets: AddWidgetOption[] | undefined;
  error?: string;
  onSelectChartType: (id: string) => void;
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
  chartTypes,
  templates,
  widgets,
  error,
  onSelectChartType,
  onSelectTemplate,
  onSelectWidget,
  onTabChange,
}: AddWidgetContentProps) {
  const [tab, setTab] = useState<AddWidgetTab>("home-cards");
  const [query, setQuery] = useState("");
  const listClassName = "mt-3 h-72 overflow-y-auto";
  return (
    <Dialog.Body separators="both">
      <div className="flex flex-col gap-3">
        {composer}
        <section>
          <h3 className="text-muted-foreground mb-2 text-xs font-medium">
            Start from scratch
          </h3>
          <ChartTypeRow options={chartTypes} onSelect={onSelectChartType} />
        </section>
        <Tabs
          value={tab}
          onValueChange={(value) => {
            const next = value as AddWidgetTab;
            setTab(next);
            onTabChange(next);
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <Tabs.List variant="inset" size="sm" aria-label="Widget lists">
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
            <div className={listClassName}>
              <OptionList
                options={matching(templates, query)}
                onSelect={onSelectTemplate}
              />
            </div>
          </Tabs.Content>
          <Tabs.Content value="project">
            {error ? (
              <p className={`text-destructive ${listClassName}`} role="alert">
                {error}
              </p>
            ) : (
              <div className={listClassName}>
                <OptionList
                  options={matching(widgets, query)}
                  art
                  onSelect={onSelectWidget}
                />
              </div>
            )}
          </Tabs.Content>
        </Tabs>
      </div>
    </Dialog.Body>
  );
}
