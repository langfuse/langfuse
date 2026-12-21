import { clsx } from "clsx";
import { type ComponentProps } from "react";
import { Info } from "@langfuse/icons";
import { Card } from "../Card/Card.pure";
import { DataCardActionBar } from "../DataCardActionBar/DataCardActionBar.pure";
import { MultiSelectTagInput } from "@/src/components/design-system/fields/MultiSelectTagInput/MultiSelectTagInput.pure";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput.pure";
import { Badge } from "@/src/components/design-system/Badge/Badge.pure";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs.pure";
import { Tag } from "@/src/components/design-system/Tag/Tag.pure";
import { OverflowList } from "@/src/components/design-system/OverflowList/OverflowList.pure";
import {
  VisualizationFrame,
  type Visualization,
} from "../charts/VisualizationFrame/VisualizationFrame.pure";

export type DataCardActions = ComponentProps<
  typeof DataCardActionBar
>["actions"] & {
  inline?: boolean;
  noCapture?: boolean;
};

export function DataCard({
  title,
  description,
  badge,
  filter,
  controls = [],
  tabs,
  actions,
  content,
  metric,
}: {
  title: string;
  description?: string | null;
  badge?: { text: string; description: string };
  /**
   * What the card is filtered by, chosen elsewhere on the page (e.g. selected
   * table rows); each item can be removed, but nothing is picked here.
   */
  filter?: {
    label: string;
    items: { value: string; label: string }[];
    onRemove: (value: string) => void;
  };
  controls?: ({
    id: string;
    label: string;
  } & (
    | ({ type: "multiselect" } & Pick<
        ComponentProps<typeof MultiSelectTagInput<string>>,
        | "value"
        | "options"
        | "onValueChange"
        | "placeholder"
        | "searchPlaceholder"
        | "emptyMessage"
        | "selectAllLabel"
        | "disabled"
      >)
    | ({ type: "select" } & Pick<
        ComponentProps<typeof SelectInput<string>>,
        "value" | "options" | "onValueChange" | "disabled"
      >)
  ))[];
  tabs?: {
    value: string;
    options: { value: string; label: string }[];
    onValueChange: (value: string) => void;
    /**
     * `underline` (default): tabs below the header, for distinct views.
     * `toggle`: a compact switch in the header, for options of one view such as its bucket size.
     */
    variant?: "underline" | "toggle";
  };
  actions?: DataCardActions;
  content: Visualization;
  metric?: {
    value: string | number;
    description?: string;
    documentation?: ComponentProps<"button">;
  };
}) {
  const hasData = !["loading", "empty", "error", "confirmation"].includes(
    content.type,
  );
  const chart = <VisualizationFrame content={content} />;
  const cardContent = (
    <div
      className="relative flex min-h-0 flex-1 flex-col gap-4 p-4 pt-0"
      aria-busy={content.type === "loading"}
    >
      {(hasData || content.type === "loading") && metric && (
        <div
          aria-hidden={content.type === "loading" ? true : undefined}
          inert={content.type === "loading" ? true : undefined}
          className={
            content.type === "loading"
              ? "animate-in flex flex-col items-start opacity-50 blur-xs select-none"
              : "animate-in flex flex-col items-start"
          }
        >
          <div className="text-3xl font-bold">{metric.value}</div>
          {(metric.description || metric.documentation) && (
            <div className="flex min-w-0 items-center gap-1">
              {metric.description && (
                <p className="text-muted-foreground text-sm">
                  {metric.description}
                </p>
              )}
              {metric.documentation && (
                <button
                  type="button"
                  aria-label="More information"
                  className="text-muted-foreground inline-flex cursor-help items-center px-1 whitespace-nowrap"
                  {...metric.documentation}
                >
                  <Info size="sm" />
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {!hasData || content.type === "table" ? (
        chart
      ) : (
        <div className="relative h-80 min-h-0 w-full flex-auto">
          <div className="absolute inset-0">{chart}</div>
        </div>
      )}
    </div>
  );

  const tabTriggers = tabs?.options.map((option) => (
    <Tabs.Trigger
      key={option.value}
      value={option.value}
      label={option.label}
    />
  ));
  const isToggle = tabs?.variant === "toggle";
  const hasHeaderControls =
    (filter?.items.length ?? 0) > 0 || isToggle || controls.length > 0;
  const actionBar = actions && (
    <DataCardActionBar actions={actions} noCapture={actions.noCapture} />
  );

  const header = (
    <div
      data-card-drag-handle={actions?.draggable ? "" : undefined}
      className={clsx(
        "flex shrink-0 flex-col px-4 pt-3 pb-4",
        actions?.draggable && "lg:cursor-grab lg:active:cursor-grabbing",
      )}
    >
      <div
        className={
          actions?.inline
            ? "grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2"
            : "flex h-5 min-w-0 items-center justify-between gap-3"
        }
      >
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-w-0 items-center gap-1.5">
            <h3
              className="truncate text-base leading-5 font-bold tracking-tight"
              title={title}
            >
              {title}
            </h3>
            {badge && (
              <Badge
                color="filled"
                text={badge.text}
                title={badge.description}
              />
            )}
          </div>
        </div>
        {actions?.inline && actionBar}
        <div
          className={
            actions?.inline
              ? "col-span-2 flex min-w-0 items-center gap-2 empty:hidden"
              : "flex max-w-2/3 min-w-0 items-center justify-end gap-2"
          }
        >
          {filter && filter.items.length > 0 && <FilterTags filter={filter} />}
          {tabs && isToggle && (
            <div className="flex shrink-0">
              <Tabs.List
                variant="inset"
                size="sm"
                aria-label={`${title} options`}
              >
                {tabTriggers}
              </Tabs.List>
            </div>
          )}
          {controls.map((control) => (
            <div
              key={control.id}
              className={actions?.inline ? "min-w-0 flex-1" : "w-80 min-w-0"}
            >
              {control.type === "multiselect" ? (
                <MultiSelectTagInput
                  aria-label={control.label}
                  value={control.value}
                  options={control.options}
                  onValueChange={control.onValueChange}
                  placeholder={control.placeholder}
                  searchPlaceholder={control.searchPlaceholder}
                  emptyMessage={control.emptyMessage}
                  selectAllLabel={control.selectAllLabel}
                  disabled={control.disabled}
                />
              ) : (
                <SelectInput
                  aria-label={control.label}
                  placeholder={control.label}
                  value={control.value}
                  disabled={control.disabled}
                  onValueChange={control.onValueChange}
                  options={control.options}
                />
              )}
            </div>
          ))}
          {!actions?.inline &&
            actionBar &&
            (hasHeaderControls ? (
              actionBar
            ) : (
              <div className="group-focus-within:bg-background group-hover:bg-background has-aria-expanded:bg-background pointer-events-none absolute top-2 right-3 flex rounded-sm group-focus-within:pointer-events-auto group-hover:pointer-events-auto has-aria-expanded:pointer-events-auto pointer-coarse:pointer-events-auto pointer-coarse:static [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:static">
                {actionBar}
              </div>
            ))}
        </div>
      </div>
      {description && (
        <p
          className="text-muted-foreground truncate text-sm"
          title={description}
        >
          {description}
        </p>
      )}
    </div>
  );

  return (
    <Card layout="fill">
      <div className="flex h-full min-h-0 w-full flex-col">
        {tabs ? (
          <Tabs
            layout="fill"
            value={tabs.value}
            onValueChange={tabs.onValueChange}
          >
            {header}
            {!isToggle && (
              <div className="mb-4 h-9 shrink-0 border-b px-4 sm:px-0">
                <Tabs.List
                  variant="underline"
                  overflow="menu"
                  aria-label={`${title} tabs`}
                >
                  {tabTriggers}
                </Tabs.List>
              </div>
            )}
            <Tabs.Content value={tabs.value} layout="fill">
              {cardContent}
            </Tabs.Content>
          </Tabs>
        ) : (
          <>
            {header}
            {cardContent}
          </>
        )}
      </div>
    </Card>
  );
}

function FilterTags({
  filter,
}: {
  filter: NonNullable<ComponentProps<typeof DataCard>["filter"]>;
}) {
  return (
    <div
      role="group"
      aria-label={filter.label}
      className="flex h-6 min-w-0 flex-1 items-center"
    >
      <div className="flex w-full min-w-0 justify-end">
        <OverflowList
          alignment="end"
          additionalOverflowCount={0}
          spacing="tight"
          minVisible={1}
          items={filter.items}
          getKey={(item) => item.value}
          renderItem={(item, { getItemProps }) => (
            <span {...getItemProps({ className: "max-w-48 min-w-10 shrink" })}>
              <FilterTag item={item} onRemove={filter.onRemove} />
            </span>
          )}
          renderOverflow={({ overflowItemCount }) => (
            <span
              className="flex shrink-0"
              title={`${overflowItemCount} more selected`}
            >
              <Tag text={`+${overflowItemCount}`} />
            </span>
          )}
        />
      </div>
    </div>
  );
}

function FilterTag({
  item,
  onRemove,
}: {
  item: { value: string; label: string };
  onRemove: (value: string) => void;
}) {
  const handleRemove = () => onRemove(item.value);
  return <Tag text={item.label} remove={{ onRemove: handleRemove }} />;
}
