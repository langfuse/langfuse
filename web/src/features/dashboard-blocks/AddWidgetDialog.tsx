import * as DialogPrimitive from "@radix-ui/react-dialog";
import { LayoutGrid, LayoutTemplate } from "@langfuse/icons";
import { type ComponentProps, useId, useState } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { InAppAgentAiFeaturesOffComposer } from "@/src/features/in-app-agent/components/InAppAgentAiFeaturesOffComposer";
import { InAppAgentWidgetComposer } from "@/src/features/in-app-agent/components/InAppAgentWidgetComposer";
import { ListCard } from "./ListCard";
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

/** Blank while the list is loading, so the card keeps its height. */
function countLabel(count: number | undefined, noun: string) {
  return count === undefined
    ? "\u00a0"
    : `${count} ${noun}${count === 1 ? "" : "s"}`;
}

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

type AddWidgetContentProps = {
  /** Shows the Halo prompt field, disabled with AI features off; left out when the assistant is unavailable. */
  halo?:
    | ({ status: "ready" } & Omit<
        ComponentProps<typeof InAppAgentWidgetComposer>,
        "onSubmitted"
      >)
    | ({ status: "aiFeaturesOff" } & Pick<
        ComponentProps<typeof InAppAgentAiFeaturesOffComposer>,
        "organizationId"
      >);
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
  availability,
  ...content
}: AddWidgetContentProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  availability?:
    | { type: "loading" }
    | { type: "unavailable"; message: string; onRetry?: () => void };
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <Dialog title="Add widget" size="lg" noCapture>
        {availability ? (
          <Dialog.Body separators="both">
            {availability.type === "loading" ? (
              <p className="text-muted-foreground py-8" role="status">
                Loading widget options…
              </p>
            ) : (
              <div className="flex flex-col items-start gap-4 py-4">
                <p role="alert">{availability.message}</p>
                {availability.onRetry && (
                  <Button
                    variant="outline"
                    text="Try again"
                    onClick={availability.onRetry}
                  />
                )}
              </div>
            )}
          </Dialog.Body>
        ) : (
          <AddWidgetContent
            {...content}
            onHaloSubmitted={() => onOpenChange(false)}
          />
        )}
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
        {halo?.status === "ready" && (
          <InAppAgentWidgetComposer
            openAssistant={halo.openAssistant}
            submit={halo.submit}
            onSubmitted={onHaloSubmitted}
          />
        )}
        {halo?.status === "aiFeaturesOff" && (
          <InAppAgentAiFeaturesOffComposer
            label="Describe the widget you want"
            submitLabel="Add with Langfuse Halo"
            organizationId={halo.organizationId}
            entryPoint="dashboard_widget"
          />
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
              detail={countLabel(templates?.length, "template")}
              disclosure={{ expanded: list === "home-cards", controls: listId }}
              onClick={() => toggle("home-cards")}
            />
            <ListCard
              icon={LayoutGrid}
              title="Add one of your widgets"
              detail={countLabel(widgets?.length, "widget")}
              disclosure={{ expanded: list === "project", controls: listId }}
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
