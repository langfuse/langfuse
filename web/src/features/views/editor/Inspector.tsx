import { RESOURCE_CATALOG, RESOURCE_IDS } from "../data/resources";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { VIEW_FILTER_REGISTRY } from "../data/filterRegistry";
import { SAMPLE_DATASET_IDS } from "@/src/features/views/gallery/datasets";
import { useMemo, useRef, type ReactNode } from "react";
import { PlusIcon, TrashIcon } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { CodeSection } from "@/src/components/design-system/CodeSection/CodeSection";
import { Table } from "@/src/components/design-system/table/Table";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import {
  AGGREGATIONS,
  FILTER_COLUMNS,
  METRIC_VIEWS,
  UNITS,
  VIEW_LIMITS,
  acceptsDataInput,
  type FilterTemplate,
  type ViewBlock,
  type ViewLink,
  type ViewPage,
  type ViewRequest,
  type ViewTransform,
} from "@/src/features/views/definition/schema";
import { METRIC_FIELDS, REQUEST_CATALOG } from "@/src/features/views/catalog";
import { type Cell } from "@/src/features/views/data/table";
import { type DataNodeState } from "@/src/features/views/data/useViewData";
import { useViewRuntime } from "@/src/features/views/runtime";
import { Field, columnOptions } from "@/src/features/views/editor/Field";

const NONE = "__none";

const CHART_TYPES = [
  { value: "LINE_TIME_SERIES", label: "Line over time" },
  { value: "AREA_TIME_SERIES", label: "Area over time" },
  { value: "BAR_TIME_SERIES", label: "Bars over time" },
  { value: "VERTICAL_BAR", label: "Vertical bars" },
  { value: "HORIZONTAL_BAR", label: "Horizontal bars" },
  { value: "PIE", label: "Pie" },
  { value: "NUMBER", label: "Number" },
  { value: "HISTOGRAM", label: "Histogram" },
  { value: "PIVOT_TABLE", label: "Pivot table" },
] as const;

const UNIT_LABELS: Record<(typeof UNITS)[number], string> = {
  none: "Plain number",
  ms: "Milliseconds",
  s: "Seconds",
  usd: "US dollars",
  percent: "Percent (0 to 1)",
  datetime: "Date and time",
};
const UNIT_OPTIONS = UNITS.map((unit) => ({
  value: unit,
  label: UNIT_LABELS[unit],
}));

function Section({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 border-t pt-4 first:border-t-0 first:pt-0">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold">{title}</h3>
          {description ? (
            <p className="text-muted-foreground text-xs">{description}</p>
          ) : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The first rows of a data node, so an author sees what a widget receives. */
function pendingMessage(node: DataNodeState) {
  if (node.status === "waiting") return "Waiting for the page parameter.";
  if (node.status === "loading") return "Loading.";
  return node.error || "Failed.";
}

function DataPreview({ node }: { node: DataNodeState | undefined }) {
  const columns = useMemo(
    () =>
      (node?.table.columns ?? []).map((column) =>
        createTextTableColumn<Record<string, Cell>, string>({
          id: column.key,
          header: column.key,
          accessorFn: (row) => {
            const value = row[column.key];
            const text =
              value === null || value === undefined ? "" : String(value);
            return text.length > 60 ? `${text.slice(0, 60)}…` : text;
          },
        }),
      ),
    [node?.table.columns],
  );
  if (!node) return <p className="text-muted-foreground text-sm">No data.</p>;
  if (node.status !== "ready")
    return (
      <p
        className={
          node.status === "error"
            ? "text-destructive text-sm"
            : "text-muted-foreground text-sm"
        }
      >
        {pendingMessage(node)}
      </p>
    );
  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted-foreground text-xs">
        {node.table.rows.length} rows · columns{" "}
        {node.table.columns.map((column) => column.key).join(", ")}
      </p>
      <div className="max-h-64 overflow-auto rounded-md border">
        <Table
          tableName={`view-preview-${node.id}`}
          columns={columns}
          data={{ status: "success", data: node.table.rows.slice(0, 10) }}
          rowHeight="s"
          noResultsMessage="No rows."
        />
      </div>
    </div>
  );
}

function FiltersEditor({
  filters,
  onChange,
}: {
  filters: FilterTemplate[];
  onChange: (filters: FilterTemplate[]) => void;
}) {
  const options = [...FILTER_COLUMNS, "metadata" as const].map((column) => ({
    value: column,
    label: column,
  }));
  const set = (index: number, filter: FilterTemplate) =>
    onChange(filters.map((current, at) => (at === index ? filter : current)));
  return (
    <Section
      title="Filters"
      description="Values may use the page parameter, for example {{agent}}."
      action={
        <IconButton
          label="Add filter"
          icon={PlusIcon}
          size="md"
          disabled={filters.length >= VIEW_LIMITS.maxFilters}
          onClick={() => onChange([...filters, { column: "name", value: "" }])}
        />
      }
    >
      {filters.length === 0 ? (
        <p className="text-muted-foreground text-sm">No filters.</p>
      ) : null}
      {filters.map((filter, index) => (
        <div key={index} className="flex items-end gap-2">
          <div className="w-36 shrink-0">
            <Field.Select
              label="Column"
              value={filter.column}
              options={options}
              onChange={(column) =>
                set(
                  index,
                  column === "metadata"
                    ? { column, key: "", value: filter.value }
                    : { column, value: filter.value },
                )
              }
            />
          </div>
          {filter.column === "metadata" ? (
            <Field
              label="Key"
              value={filter.key}
              onChange={(key) => set(index, { ...filter, key })}
            />
          ) : null}
          <Field
            label="Equals"
            value={filter.value}
            onChange={(value) => set(index, { ...filter, value })}
          />
          <IconButton
            label="Remove filter"
            icon={TrashIcon}
            variant="ghost"
            size="md"
            onClick={() => onChange(filters.filter((_, at) => at !== index))}
          />
        </div>
      ))}
    </Section>
  );
}

function LinkEditor({
  link,
  columns,
  onChange,
}: {
  link: ViewLink | undefined;
  columns: string[];
  onChange: (link: ViewLink | undefined) => void;
}) {
  const { definition } = useViewRuntime();
  return (
    <Section
      title="On click"
      description="Open another page of this view, passing a column as its parameter."
    >
      <Field.Select
        label="Target page"
        value={link?.page ?? NONE}
        options={[
          { value: NONE, label: "Nothing" },
          ...definition.pages.map((page) => ({
            value: page.id,
            label: page.title,
          })),
        ]}
        onChange={(page) =>
          onChange(
            page === NONE ? undefined : { open: "navigate", ...link, page },
          )
        }
      />
      {link ? (
        <>
          <Field.Select
            label="Parameter column"
            value={link.param ?? NONE}
            options={[
              { value: NONE, label: "No parameter" },
              ...columnOptions(columns, link.param),
            ]}
            onChange={(param) =>
              onChange({ ...link, param: param === NONE ? undefined : param })
            }
          />
          <Field.Select
            label="Open as"
            value={link.open}
            options={[
              { value: "navigate", label: "Page" },
              { value: "popup", label: "Pop-up" },
            ]}
            onChange={(open) => onChange({ ...link, open })}
          />
        </>
      ) : null}
    </Section>
  );
}

function ColumnListEditor({
  title,
  items,
  columns,
  max,
  min = 0,
  onChange,
}: {
  title: string;
  items: { column: string; label: string; unit: (typeof UNITS)[number] }[];
  columns: string[];
  max: number;
  min?: number;
  onChange: (
    items: { column: string; label: string; unit: (typeof UNITS)[number] }[],
  ) => void;
}) {
  const set = (index: number, item: (typeof items)[number]) =>
    onChange(items.map((current, at) => (at === index ? item : current)));
  return (
    <Section
      title={title}
      action={
        <IconButton
          label={`Add to ${title.toLowerCase()}`}
          icon={PlusIcon}
          size="md"
          disabled={items.length >= max || columns.length === 0}
          onClick={() =>
            onChange([
              ...items,
              { column: columns[0]!, label: columns[0]!, unit: "none" },
            ])
          }
        />
      }
    >
      {items.map((item, index) => (
        <div
          key={index}
          className="grid grid-cols-[1fr_1fr_auto] items-end gap-2"
        >
          <Field.Select
            label="Column"
            value={item.column}
            options={columnOptions(columns, item.column)}
            onChange={(column) => set(index, { ...item, column })}
          />
          <Field
            label="Label"
            value={item.label}
            onChange={(label) => set(index, { ...item, label })}
          />
          <IconButton
            label="Remove column"
            icon={TrashIcon}
            variant="ghost"
            size="md"
            disabled={items.length <= min}
            onClick={() => onChange(items.filter((_, at) => at !== index))}
          />
          <div className="col-span-2">
            <Field.Select
              label="Format"
              value={item.unit}
              options={UNIT_OPTIONS}
              onChange={(unit) => set(index, { ...item, unit })}
            />
          </div>
        </div>
      ))}
    </Section>
  );
}

function BlockInspector({
  block,
  onChange,
  onCreateRequest,
  onEditSource,
}: {
  block: ViewBlock;
  onChange: (block: ViewBlock) => void;
  onCreateRequest: (kind: ViewRequest["kind"]) => void;
  onEditSource: (id: string) => void;
}) {
  const { page, nodes } = useViewRuntime();
  const sourceId = "input" in block ? block.input : undefined;
  const input = sourceId ? nodes.get(sourceId) : undefined;
  const markdownInput = useRef<HTMLTextAreaElement>(null);
  const columns = input?.table.columns.map((column) => column.key) ?? [];
  const dataOptions = [
    ...page.requests.map((node) => ({
      value: node.id,
      label: `${node.label} · API request`,
    })),
    ...page.transforms.map((node) => ({
      value: node.id,
      label: `${node.label} · Transform`,
    })),
  ];

  return (
    <div className="flex flex-col gap-4">
      {acceptsDataInput(block) ? (
        <Section
          title="Data source"
          description="Connect this widget to an API request or a transform. Its result provides the columns below."
        >
          <Field.Select
            label="Data source"
            value={sourceId || NONE}
            options={[
              {
                value: NONE,
                label:
                  block.kind === "markdown"
                    ? "Static text (no data source)"
                    : "Choose a data source",
              },
              ...dataOptions,
            ]}
            onChange={(value) => {
              if (value !== NONE) return onChange({ ...block, input: value });
              if (block.kind === "markdown")
                return onChange({ ...block, input: undefined });
              onChange({ ...block, input: "" });
            }}
          />
          <DropdownMenu
            items={Object.entries(REQUEST_CATALOG).map(([kind, request]) => ({
              id: kind,
              type: "item" as const,
              title: request.label,
              description: request.description,
              onClick: () => onCreateRequest(kind as ViewRequest["kind"]),
            }))}
          >
            {({ getTriggerProps }) => (
              <Button
                text="New API request"
                icon={PlusIcon}
                variant="outline"
                disabled={
                  page.requests.length >= VIEW_LIMITS.maxRequestsPerPage
                }
                {...getTriggerProps()}
              />
            )}
          </DropdownMenu>
          {sourceId ? (
            <Button
              text="Edit data source"
              variant="text"
              disabled={
                !dataOptions.some((option) => option.value === sourceId)
              }
              onClick={() => onEditSource(sourceId)}
            />
          ) : null}
        </Section>
      ) : null}
      <Section title="Content">
        <Field
          label="Title"
          value={block.title}
          onChange={(title) => onChange({ ...block, title })}
        />
      </Section>

      {block.kind === "chart" ? (
        <Section
          title="Chart"
          description="The same renderer dashboard widgets use."
        >
          <Field.Select
            label="Chart type"
            value={block.chartType}
            options={CHART_TYPES}
            onChange={(chartType) => onChange({ ...block, chartType })}
          />
          <Field.Select
            label="Value column"
            value={block.y}
            options={columnOptions(columns, block.y)}
            onChange={(y) => onChange({ ...block, y })}
          />
          <Field.Select
            label="Time or category column"
            value={block.x ?? NONE}
            options={[
              { value: NONE, label: "None" },
              ...columnOptions(columns, block.x),
            ]}
            onChange={(x) =>
              onChange({ ...block, x: x === NONE ? undefined : x })
            }
          />
          <Field.Select
            label="Breakdown column"
            value={block.series ?? NONE}
            options={[
              { value: NONE, label: "None" },
              ...columnOptions(columns, block.series),
            ]}
            onChange={(series) =>
              onChange({
                ...block,
                series: series === NONE ? undefined : series,
              })
            }
          />
          <Field.Select
            label="Format"
            value={block.unit}
            options={UNIT_OPTIONS}
            onChange={(unit) => onChange({ ...block, unit })}
          />
        </Section>
      ) : null}

      {block.kind === "markdown" ? (
        <Section
          title="Text"
          description="Markdown. The tile grows with its content when full width."
        >
          <Field.TextArea
            label="Markdown"
            value={block.content}
            onChange={(content) => onChange({ ...block, content })}
            inputRef={markdownInput}
          />
          {sourceId ? (
            <>
              <Field.Select
                label="Render rows"
                value={block.renderRows ?? "first"}
                options={[
                  { value: "first", label: "First row" },
                  { value: "each", label: "Repeat for each row" },
                ]}
                onChange={(renderRows) => onChange({ ...block, renderRows })}
              />
              <DropdownMenu
                items={[
                  ...columns.map((column) => ({
                    id: column,
                    title: column,
                    token: `{{row.${column}}}`,
                  })),
                  {
                    id: "row_count",
                    title: "Row count",
                    token: "{{rows.length}}",
                  },
                ].map((item) => ({
                  id: item.id,
                  type: "item" as const,
                  title: item.title,
                  description: item.token,
                  onClick: () => {
                    const input = markdownInput.current;
                    const start = input?.selectionStart ?? block.content.length;
                    const end = input?.selectionEnd ?? start;
                    onChange({
                      ...block,
                      content:
                        block.content.slice(0, start) +
                        item.token +
                        block.content.slice(end),
                    });
                    requestAnimationFrame(() => {
                      input?.focus();
                      input?.setSelectionRange(
                        start + item.token.length,
                        start + item.token.length,
                      );
                    });
                  },
                }))}
              >
                {({ getTriggerProps }) => (
                  <Button
                    text="Insert result field"
                    icon={PlusIcon}
                    variant="outline"
                    {...getTriggerProps()}
                  />
                )}
              </DropdownMenu>
              <p className="text-muted-foreground text-xs">
                Use {"{{row.column}}"} for values. Bindings insert text; link
                and image destinations stay static.
              </p>
            </>
          ) : null}
        </Section>
      ) : null}

      {block.kind === "cards" ? (
        <>
          <Section title="Cards" description="One card per row.">
            <Field.Select
              label="Card title column"
              value={block.titleColumn}
              options={columnOptions(columns, block.titleColumn)}
              onChange={(titleColumn) => onChange({ ...block, titleColumn })}
            />
          </Section>
          <ColumnListEditor
            title="Stats"
            items={block.stats}
            columns={columns}
            max={4}
            onChange={(stats) => onChange({ ...block, stats })}
          />
          <LinkEditor
            link={block.link}
            columns={columns}
            onChange={(link) => onChange({ ...block, link })}
          />
        </>
      ) : null}

      {block.kind === "table" ? (
        <>
          <ColumnListEditor
            title="Columns"
            items={block.columns}
            columns={columns}
            max={8}
            min={1}
            onChange={(next) => onChange({ ...block, columns: next })}
          />
          <LinkEditor
            link={block.link}
            columns={columns}
            onChange={(link) => onChange({ ...block, link })}
          />
        </>
      ) : null}

      {block.kind === "filter" ? (
        <Section
          title="Filter output"
          description="Only connected requests consume these filters. Set defaults here; changes made while viewing the page are temporary."
        >
          <TableSearchBar
            tableName={`view-default-${block.id}`}
            registry={VIEW_FILTER_REGISTRY}
            filterState={block.defaultFilters ?? []}
            setFilterState={(defaultFilters) =>
              onChange({ ...block, defaultFilters })
            }
            observed={undefined}
            isV4
            inset
          />
        </Section>
      ) : null}

      {block.kind === "eventsTable" ? (
        <>
          <Section
            title="Observations table"
            description="Runs events.all with its connected filter widget and the time range."
          >
            <FilterSourceField
              value={block.filterSource}
              onChange={(filterSource) => onChange({ ...block, filterSource })}
            />
          </Section>
          <FiltersEditor
            filters={block.filters}
            onChange={(filters) => onChange({ ...block, filters })}
          />
        </>
      ) : null}

      {block.kind === "trace" ? (
        <Section
          title="Trace"
          description="Fetches the trace itself, the same way the trace peek does."
        >
          <Field
            label="Trace id"
            description="Usually the page parameter, for example {{traceId}}."
            value={block.traceId}
            onChange={(traceId) => onChange({ ...block, traceId })}
          />
        </Section>
      ) : null}

      {sourceId ? (
        <Section title="Source preview">
          <DataPreview node={input} />
        </Section>
      ) : null}
    </div>
  );
}

function FilterSourceField({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const { page } = useViewRuntime();
  const filters = page.tabs.flatMap((tab) =>
    tab.blocks.filter((block) => block.kind === "filter"),
  );
  return (
    <Field.Select
      label="Filter widget"
      value={value ?? NONE}
      options={[
        { value: NONE, label: "None" },
        ...filters.map((block) => ({ value: block.id, label: block.title })),
      ]}
      onChange={(next) => onChange(next === NONE ? undefined : next)}
    />
  );
}

function MetricsFields({
  request,
  onChange,
}: {
  request: Extract<ViewRequest, { kind: "metrics" }>;
  onChange: (request: ViewRequest) => void;
}) {
  const fields = METRIC_FIELDS[request.view];
  const setMetric = (index: number, metric: (typeof request.metrics)[number]) =>
    onChange({
      ...request,
      metrics: request.metrics.map((current, at) =>
        at === index ? metric : current,
      ),
    });
  return (
    <>
      <Section title="Query">
        <Field.Select
          label="Data"
          value={request.view}
          options={METRIC_VIEWS.map((view) => ({
            value: view,
            label: view === "observations" ? "Observations" : "Traces",
          }))}
          onChange={(view) => onChange({ ...request, view })}
        />
        <Field.Select
          label="Group by"
          value={request.dimensions[0] ?? NONE}
          options={[
            { value: NONE, label: "Nothing" },
            ...columnOptions(fields.dimensions, request.dimensions[0]),
          ]}
          onChange={(dimension) =>
            onChange({
              ...request,
              dimensions: dimension === NONE ? [] : [dimension],
            })
          }
        />
        <Field.Switch
          label="Split into time buckets"
          checked={request.timeSeries}
          onChange={(timeSeries) => onChange({ ...request, timeSeries })}
        />
      </Section>
      <Section
        title="Metrics"
        description="Each metric becomes a column named by its output name."
        action={
          <IconButton
            label="Add metric"
            icon={PlusIcon}
            size="md"
            disabled={request.metrics.length >= 4}
            onClick={() =>
              onChange({
                ...request,
                metrics: [
                  ...request.metrics,
                  {
                    measure: "count",
                    aggregation: "count",
                    as: `metric_${request.metrics.length + 1}`,
                  },
                ],
              })
            }
          />
        }
      >
        {request.metrics.map((metric, index) => (
          <div
            key={index}
            className="grid grid-cols-[1fr_1fr_auto] items-end gap-2"
          >
            <Field.Select
              label="Measure"
              value={metric.measure}
              options={columnOptions(fields.measures, metric.measure)}
              onChange={(measure) => setMetric(index, { ...metric, measure })}
            />
            <Field.Select
              label="Aggregation"
              value={metric.aggregation}
              options={AGGREGATIONS.map((value) => ({ value, label: value }))}
              onChange={(aggregation) =>
                setMetric(index, { ...metric, aggregation })
              }
            />
            <IconButton
              label="Remove metric"
              icon={TrashIcon}
              variant="ghost"
              size="md"
              disabled={request.metrics.length <= 1}
              onClick={() =>
                onChange({
                  ...request,
                  metrics: request.metrics.filter((_, at) => at !== index),
                })
              }
            />
            <div className="col-span-2">
              <Field
                label="Output name"
                value={metric.as}
                onChange={(as) => setMetric(index, { ...metric, as })}
              />
            </div>
          </div>
        ))}
      </Section>
      <FiltersEditor
        filters={request.filters}
        onChange={(filters) => onChange({ ...request, filters })}
      />
    </>
  );
}

function RequestInspector({
  request,
  onChange,
}: {
  request: ViewRequest;
  onChange: (request: ViewRequest) => void;
}) {
  const { nodes } = useViewRuntime();
  const node = nodes.get(request.id);
  return (
    <div className="flex flex-col gap-4">
      <Section title="Request">
        <Field
          label="Label"
          value={request.label}
          onChange={(label) => onChange({ ...request, label })}
        />
      </Section>
      {request.kind !== "trace" &&
      (request.kind !== "resource" ||
        RESOURCE_CATALOG[request.resource].supportsFilters) ? (
        <Section title="Filter input">
          <FilterSourceField
            value={request.filterSource}
            onChange={(filterSource) => onChange({ ...request, filterSource })}
          />
        </Section>
      ) : null}
      {request.kind === "resource" ? (
        <Section
          title="Project API"
          description={RESOURCE_CATALOG[request.resource].description}
        >
          <Field.Select
            label="Resource"
            value={request.resource}
            options={RESOURCE_IDS.map((value) => ({
              value,
              label: RESOURCE_CATALOG[value].label,
            }))}
            onChange={(resource) =>
              onChange({
                ...request,
                resource,
                resourceId: undefined,
                label: RESOURCE_CATALOG[resource].label,
                limit: Math.min(
                  request.limit,
                  RESOURCE_CATALOG[resource].maxLimit,
                ),
              })
            }
          />
          {RESOURCE_CATALOG[request.resource].resourceIdLabel ? (
            <Field
              label={RESOURCE_CATALOG[request.resource].resourceIdLabel!}
              description="May use a page parameter, for example {{datasetId}}."
              value={request.resourceId ?? ""}
              onChange={(resourceId) =>
                onChange({ ...request, resourceId: resourceId || undefined })
              }
            />
          ) : null}
          <Field.Number
            label="Maximum rows"
            value={request.limit}
            min={1}
            max={RESOURCE_CATALOG[request.resource].maxLimit}
            onChange={(limit) => onChange({ ...request, limit })}
          />
          <p className="text-muted-foreground text-xs">
            First page only.{" "}
            {RESOURCE_CATALOG[request.resource].dateRange
              ? "Uses the selected date range."
              : "Includes all dates."}{" "}
            {RESOURCE_CATALOG[request.resource].supportsFilters
              ? "Accepts connected filters supported by this resource."
              : "This resource does not accept a filter cable."}
          </p>
        </Section>
      ) : null}
      {request.kind === "sample" ? (
        <Section
          title="Synthetic dataset"
          description="Curated demo rows. This source makes no network request."
        >
          <Field.Select
            label="Dataset"
            value={request.dataset}
            options={SAMPLE_DATASET_IDS.map((value) => ({
              value,
              label: value.replaceAll("_", " "),
            }))}
            onChange={(dataset) => onChange({ ...request, dataset })}
          />
          {request.filters.map((filter, index) => (
            <div key={index} className="flex gap-2">
              <Field
                label="Column"
                value={filter.column}
                onChange={(column) =>
                  onChange({
                    ...request,
                    filters: request.filters.map((current, at) =>
                      at === index ? { ...current, column } : current,
                    ),
                  })
                }
              />
              <Field
                label="Equals"
                value={filter.value}
                onChange={(value) =>
                  onChange({
                    ...request,
                    filters: request.filters.map((current, at) =>
                      at === index ? { ...current, value } : current,
                    ),
                  })
                }
              />
            </div>
          ))}
        </Section>
      ) : null}
      {request.kind === "metrics" ? (
        <MetricsFields request={request} onChange={onChange} />
      ) : null}
      {request.kind === "observations" ? (
        <>
          <Section title="Query">
            <Field.Number
              label="Rows"
              value={request.limit}
              min={1}
              max={VIEW_LIMITS.maxObservationRows}
              onChange={(limit) => onChange({ ...request, limit })}
            />
          </Section>
          <FiltersEditor
            filters={request.filters}
            onChange={(filters) => onChange({ ...request, filters })}
          />
        </>
      ) : null}
      {request.kind === "trace" ? (
        <Section title="Query">
          <Field
            label="Trace id"
            description="Usually the page parameter, for example {{traceId}}."
            value={request.traceId}
            onChange={(traceId) => onChange({ ...request, traceId })}
          />
        </Section>
      ) : null}
      <Section
        title="Exact call"
        description="What this request sends after resolving templates and connected filters."
      >
        {node?.call ? (
          <CodeSection
            content={JSON.stringify(
              node.call.procedure === "resource"
                ? node.call.input.call
                : node.call,
              null,
              2,
            )}
            language="json"
            isCollapsible
            defaultCollapsed
          />
        ) : (
          <p className="text-muted-foreground text-sm">
            Not sent until the page parameter is set.
          </p>
        )}
      </Section>
      <Section title="Result">
        <DataPreview node={node} />
      </Section>
    </div>
  );
}

function TransformInspector({
  transform,
  onChange,
}: {
  transform: ViewTransform;
  onChange: (transform: ViewTransform) => void;
}) {
  const { page, nodes } = useViewRuntime();
  const node = nodes.get(transform.id);
  const position = page.transforms.findIndex(
    (item) => item.id === transform.id,
  );
  const earlier = [
    ...page.requests.map((item) => ({
      value: item.id,
      label: `${item.label} · API request`,
    })),
    ...page.transforms
      .slice(0, Math.max(0, position))
      .map((item) => ({ value: item.id, label: `${item.label} · Transform` })),
  ];
  const columnsOf = (id: string) =>
    nodes.get(id)?.table.columns.map((column) => column.key) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <Section title="Transform">
        <Field
          label="Label"
          value={transform.label}
          onChange={(label) => onChange({ ...transform, label })}
        />
      </Section>
      {transform.kind === "join" ? (
        <Section title="Join" description="Keeps every row of the first table.">
          <Field.Select
            label="Rows from"
            value={transform.left}
            options={earlier}
            onChange={(left) => onChange({ ...transform, left })}
          />
          <Field.Select
            label="Add columns from"
            value={transform.right}
            options={earlier}
            onChange={(right) => onChange({ ...transform, right })}
          />
          <Field.Select
            label="Match on column"
            value={transform.on}
            options={columnOptions(columnsOf(transform.left), transform.on)}
            onChange={(on) => onChange({ ...transform, on })}
          />
        </Section>
      ) : (
        <>
          <Section
            title="Data source"
            description="Choose an API request or an earlier transform."
          >
            <Field.Select
              label="Data source"
              value={transform.input}
              options={earlier}
              onChange={(input) => onChange({ ...transform, input })}
            />
          </Section>
          <Section
            title="Formula columns"
            description="Arithmetic on other columns: + - * / ( ), abs(), min(), max(), round()."
            action={
              <IconButton
                label="Add formula column"
                icon={PlusIcon}
                size="md"
                disabled={transform.columns.length >= 6}
                onClick={() =>
                  onChange({
                    ...transform,
                    columns: [
                      ...transform.columns,
                      {
                        name: `column_${transform.columns.length + 1}`,
                        formula: "1",
                      },
                    ],
                  })
                }
              />
            }
          >
            {transform.columns.map((column, index) => (
              <div
                key={index}
                className="grid grid-cols-[1fr_2fr_auto] items-end gap-2"
              >
                <Field
                  label="Name"
                  value={column.name}
                  onChange={(name) =>
                    onChange({
                      ...transform,
                      columns: transform.columns.map((current, at) =>
                        at === index ? { ...current, name } : current,
                      ),
                    })
                  }
                />
                <Field
                  label="Formula"
                  value={column.formula}
                  onChange={(formula) =>
                    onChange({
                      ...transform,
                      columns: transform.columns.map((current, at) =>
                        at === index ? { ...current, formula } : current,
                      ),
                    })
                  }
                />
                <IconButton
                  label="Remove formula column"
                  icon={TrashIcon}
                  variant="ghost"
                  size="md"
                  onClick={() =>
                    onChange({
                      ...transform,
                      columns: transform.columns.filter(
                        (_, at) => at !== index,
                      ),
                    })
                  }
                />
              </div>
            ))}
          </Section>
          <Section title="Sort and limit">
            <Field.Select
              label="Sort by"
              value={transform.sortBy ?? NONE}
              options={[
                { value: NONE, label: "Keep order" },
                ...columnOptions(
                  [
                    ...columnsOf(transform.input),
                    ...transform.columns.map((column) => column.name),
                  ],
                  transform.sortBy,
                ),
              ]}
              onChange={(sortBy) =>
                onChange({
                  ...transform,
                  sortBy: sortBy === NONE ? undefined : sortBy,
                })
              }
            />
            <Field.Select
              label="Direction"
              value={transform.sortDirection ?? "desc"}
              options={[
                { value: "desc", label: "Largest first" },
                { value: "asc", label: "Smallest first" },
              ]}
              onChange={(sortDirection) =>
                onChange({ ...transform, sortDirection })
              }
            />
            <Field.Number
              label="Keep rows"
              value={transform.limit ?? VIEW_LIMITS.maxRows}
              min={1}
              max={VIEW_LIMITS.maxRows}
              onChange={(limit) => onChange({ ...transform, limit })}
            />
          </Section>
        </>
      )}
      <Section title="Result">
        <DataPreview node={node} />
      </Section>
    </div>
  );
}

function PageInspector({
  page,
  canRemove,
  onChange,
  onRemove,
}: {
  page: ViewPage;
  canRemove: boolean;
  onChange: (page: ViewPage) => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Page"
        description="Pages are routed: each has its own path."
      >
        <Field
          label="Title"
          description="May use the parameter, for example {{agent}}."
          value={page.title}
          onChange={(title) => onChange({ ...page, title })}
        />
        <Field
          label="Path"
          value={page.slug}
          onChange={(slug) => onChange({ ...page, slug })}
        />
      </Section>
      <Section
        title="Parameter"
        description="A page with a parameter reads it from its path, like /agent/<name>."
      >
        <Field.Switch
          label="Receives a parameter"
          checked={Boolean(page.param)}
          onChange={(checked) =>
            onChange({
              ...page,
              param: checked ? { name: "id", label: "Id" } : undefined,
            })
          }
        />
        {page.param ? (
          <>
            <Field
              label="Name"
              description={`Use it as {{${page.param.name}}}.`}
              value={page.param.name}
              onChange={(name) =>
                page.param &&
                onChange({ ...page, param: { ...page.param, name } })
              }
            />
            <Field
              label="Label"
              value={page.param.label}
              onChange={(label) =>
                page.param &&
                onChange({ ...page, param: { ...page.param, label } })
              }
            />
          </>
        ) : null}
      </Section>
      <Section
        title="Tabs"
        action={
          <IconButton
            label="Add tab"
            icon={PlusIcon}
            size="md"
            disabled={page.tabs.length >= VIEW_LIMITS.maxTabs}
            onClick={() => {
              const ids = new Set(page.tabs.map((tab) => tab.id));
              let index = page.tabs.length + 1;
              while (ids.has(`tab_${index}`)) index++;
              onChange({
                ...page,
                tabs: [
                  ...page.tabs,
                  { id: `tab_${index}`, title: `Tab ${index}`, blocks: [] },
                ],
              });
            }}
          />
        }
      >
        {page.tabs.map((tab) => (
          <div key={tab.id} className="flex items-end gap-2">
            <Field
              label="Tab title"
              value={tab.title}
              onChange={(title) =>
                onChange({
                  ...page,
                  tabs: page.tabs.map((current) =>
                    current.id === tab.id ? { ...current, title } : current,
                  ),
                })
              }
            />
            <IconButton
              label="Remove tab"
              icon={TrashIcon}
              variant="ghost"
              size="md"
              disabled={page.tabs.length <= 1}
              onClick={() =>
                onChange({
                  ...page,
                  tabs: page.tabs.filter((current) => current.id !== tab.id),
                })
              }
            />
          </div>
        ))}
      </Section>
      {canRemove ? (
        <Section title="Danger zone">
          <Button text="Delete page" variant="destructive" onClick={onRemove} />
        </Section>
      ) : null}
    </div>
  );
}

export const Inspector = Object.assign(PageInspector, {
  Block: BlockInspector,
  Request: RequestInspector,
  Transform: TransformInspector,
});
