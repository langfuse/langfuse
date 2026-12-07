import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  LayoutGrid,
  LayoutTemplate,
  type IconComponent,
} from "@langfuse/icons";
import { type ComponentProps, useId, useState } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { InAppAgentWidgetComposer } from "@/src/features/in-app-agent/components/InAppAgentWidgetComposer";
import { cn } from "@/src/utils/tailwind";
import { WidgetTypeIllustration } from "./WidgetTypeIllustration";

type AddWidgetOption = {
  id: string;
  name: string;
  description?: string;
  /** Keys into WidgetTypeIllustration. */
  illustration: string;
  disabled?: boolean;
};

type AddWidgetList = "home-cards" | "project";

const tileClassName =
  "hover:bg-accent focus-visible:ring-ring flex focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:*:opacity-50";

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
          <span className="text-xs">{option.name}</span>
        </button>
      ))}
    </div>
  );
}

/** One row per option, split by hairlines: art, name, then description in its own column. */
function OptionList({
  options,
  onSelect,
}: {
  options: AddWidgetOption[];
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
          className={`${tileClassName} items-center gap-3 py-2 pr-3 pl-1.5 text-left`}
        >
          <WidgetTypeIllustration type={option.illustration} />
          <span className="flex min-w-0 flex-col md:flex-row md:items-baseline md:gap-3">
            <span className="md:w-72 md:shrink-0">{option.name}</span>
            {option.description && (
              <span
                className="text-muted-foreground truncate"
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

/** Opens or closes the list it names, shown below the cards. */
function ListCard({
  icon: Icon,
  title,
  count,
  noun,
  expanded,
  controls,
  onClick,
}: {
  icon: IconComponent;
  title: string;
  /** Undefined while the list is loading. */
  count: number | undefined;
  noun: string;
  expanded: boolean;
  controls: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-controls={expanded ? controls : undefined}
      onClick={onClick}
      className={cn(
        "focus-visible:border-foreground/40 focus-visible:ring-foreground/10 flex min-w-0 flex-1 items-center gap-3 rounded-lg border p-2 text-left transition-colors focus-visible:ring-3 focus-visible:outline-hidden",
        expanded
          ? "bg-background"
          : "bg-muted hover:bg-border border-transparent",
      )}
    >
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          expanded ? "bg-muted" : "bg-background",
        )}
      >
        <Icon size="base" color="default" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span>{title}</span>
        <span className="text-muted-foreground text-xs">
          {count === undefined
            ? "\u00a0"
            : `${count} ${noun}${count === 1 ? "" : "s"}`}
        </span>
      </span>
      <DropdownIndicator direction={expanded ? "down" : "right"} />
    </button>
  );
}

type AddWidgetContentProps = {
  /** Shows the Halo prompt field; left out when the assistant is unavailable. */
  halo?: Omit<ComponentProps<typeof InAppAgentWidgetComposer>, "onSubmitted">;
  chartTypes: AddWidgetOption[];
  /** Undefined while the lists are loading. */
  templates: AddWidgetOption[] | undefined;
  widgets: AddWidgetOption[] | undefined;
  error?: string;
  onSelectChartType: (id: string) => void;
  onSelectTemplate: (id: string) => void;
  onSelectWidget: (id: string) => void;
  /** Called when one of the two lists is opened. */
  onOpenList: (list: AddWidgetList) => void;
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
        <AddWidgetContent
          {...content}
          onHaloSubmitted={() => onOpenChange(false)}
        />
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

/** Mounted with the open dialog, so both lists start closed and the search empty. */
function AddWidgetContent({
  halo,
  onHaloSubmitted,
  chartTypes,
  templates,
  widgets,
  error,
  onSelectChartType,
  onSelectTemplate,
  onSelectWidget,
  onOpenList,
}: AddWidgetContentProps & { onHaloSubmitted: () => void }) {
  const [list, setList] = useState<AddWidgetList | null>(null);
  const [query, setQuery] = useState("");
  const listId = useId();
  const toggle = (next: AddWidgetList) => {
    if (list === next) {
      setList(null);
      return;
    }
    setList(next);
    onOpenList(next);
  };
  const listClassName = "h-72 overflow-y-auto";
  return (
    <Dialog.Body separators="both">
      <div className="flex flex-col gap-6">
        {halo && (
          <InAppAgentWidgetComposer {...halo} onSubmitted={onHaloSubmitted} />
        )}
        <section>
          <h3 className="text-muted-foreground mb-2 text-xs font-bold">
            Start from scratch
          </h3>
          <ChartTypeRow options={chartTypes} onSelect={onSelectChartType} />
        </section>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 md:flex-row">
            <ListCard
              icon={LayoutTemplate}
              title="Start from a template"
              count={templates?.length}
              noun="template"
              expanded={list === "home-cards"}
              controls={listId}
              onClick={() => toggle("home-cards")}
            />
            <ListCard
              icon={LayoutGrid}
              title="Add one of your widgets"
              count={widgets?.length}
              noun="widget"
              expanded={list === "project"}
              controls={listId}
              onClick={() => toggle("project")}
            />
          </div>
          {list && (
            <div
              id={listId}
              role="region"
              aria-label={list === "home-cards" ? "Templates" : "Your widgets"}
              className="flex flex-col gap-3"
            >
              <SearchInput
                value={query}
                onChange={setQuery}
                onSubmit={setQuery}
                placeholder={
                  list === "home-cards" ? "Search templates" : "Search widgets"
                }
              />
              {list === "project" && error ? (
                <p className={`text-destructive ${listClassName}`} role="alert">
                  {error}
                </p>
              ) : (
                <div className={listClassName}>
                  <OptionList
                    options={matching(
                      list === "home-cards" ? templates : widgets,
                      query,
                    )}
                    onSelect={
                      list === "home-cards" ? onSelectTemplate : onSelectWidget
                    }
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Dialog.Body>
  );
}
