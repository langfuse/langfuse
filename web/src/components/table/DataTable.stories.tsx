/* eslint-disable @repo/storybook-play-no-implementation-detail-assertions, no-nested-ternary */
import preview from "../../../.storybook/preview";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { expect, fireEvent, fn, waitFor } from "storybook/test";
import {
  type OnChangeFn,
  type PaginationState,
  type RowSelectionState,
} from "@tanstack/react-table";
import { type OrderByState } from "@langfuse/shared";
import Decimal from "decimal.js";

import { DataTable } from "@/src/components/table/data-table";
import {
  type LangfuseColumnDef,
  type AsyncTableData,
} from "@/src/components/table/types";
import {
  resolveRowHeightRendering,
  type CustomHeights,
  type RowHeight,
} from "@/src/components/table/data-table-row-height-switch";
import { useRowHeightRendering } from "./RowHeightRenderingProvider";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/ui/button";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { createTagsTableColumn } from "@/src/components/design-system/table/columns/createTagsTableColumn";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createFolderKeyTableColumn } from "@/src/components/design-system/table/columns/createFolderKeyTableColumn";
import { createIdTableColumn } from "@/src/components/design-system/table/columns/createIdTableColumn";
import { createNumberTableColumn } from "@/src/components/design-system/table/columns/createNumberTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { createIOTableColumn } from "@/src/components/design-system/table/columns/createIOTableColumn";
import { createDropdownTableColumn } from "@/src/components/design-system/table/columns/createDropdownTableColumn";
import { createTokenUsageTableColumn } from "@/src/components/design-system/table/columns/createTokenUsageTableColumn";
import { createLinkTableColumn } from "@/src/components/design-system/table/columns/createLinkTableColumn";
import { IdTableCell } from "@/src/components/design-system/table/components/IdTableCell/IdTableCell";
import { buildLocalIsoDatePresentation } from "@/src/fns/dates/buildLocalIsoDatePresentation.pure";
import { formatIntervalSeconds } from "@/src/fns/formatting/formatIntervalSeconds.pure";
import { IOTableCell } from "@/src/components/design-system/table/components/IOTableCell/IOTableCell";
import { MediaTag } from "@/src/components/MediaTag/MediaTag";
import { type MediaDescriptor } from "@/src/components/ui/media/mediaUtils";
import {
  LevelCountsDisplay,
  type LevelCount,
} from "@/src/components/LevelCountsDisplay";
import {
  formatAsLabel,
  LevelSymbols,
} from "@/src/components/ObservationLevelTag";
import { default as TagList } from "@/src/features/tag/components/TagList";
import { BreakdownTooltip } from "@/src/features/traces/components/BreakdownTooltip";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import {
  Copy,
  Folder,
  InfoIcon,
  ListTree,
  PlusCircle,
  Trash,
} from "@langfuse/icons";

const renderMediaReference = (descriptor: MediaDescriptor) => (
  <MediaTag contentType={descriptor.contentType} status="idle" />
);

// =============================================================================
// FIDELITY GOAL
// =============================================================================
// These stories are not hand-approximated cells — they reproduce the *real*
// table cells at the children-spacing level by reusing the exact shared
// presentational components the production tables use:
//
//   - Traces  (components/table/use-cases/traces.tsx)
//   - Prompts (features/prompts/components/prompts-table.tsx)
//
// The DataTable body (data-table.tsx) wraps every cell in a flex box whose DOM
// branch depends on (a) the accessor's *value type* — `cell.getValue()` — and
// (b) rowHeight. A plain-string accessor on rowHeight "s" gets
// `truncate leading-none`; on m/l it gets a flex column; a non-string value
// gets the raw flex box. So to match production spacing we must match BOTH the
// rendered child AND the accessor value type of each column. The rows below are
// typed exactly like the real *TableRow types so the string-vs-node branch
// fires identically (e.g. Traces `name` returns a raw string -> string branch;
// `latency` returns a number accessor with a <span> cell -> node branch).
//
// Where a real cell needs heavy runtime context (tRPC/router/peek), we render
// the standalone visual part with identical DOM/classes:
//   - tags:      real TagList in the real `flex gap-x-2 gap-y-1` wrapper,
//                instead of TagPromptPopover/TagManager (same visible children).
//   - actions:   createDropdownTableColumn (ghost MoreVertical trigger), with a
//                plain menu item instead of the tRPC-bound DeleteTraceButton.
// Everything else (TextLink, Badge, IOTableCell, LocalIsoDate, IdTableCell,
// createTokenUsageTableColumn, LevelCountsDisplay, folder links, Skeleton, the
// loading cells) is the actual production component.
//
// The IOTableCell relies on MarkdownContext; that is provided globally in
// .storybook/preview.tsx (mirroring how the app wraps every page), not per
// story, so no story needs a setup play function to make cells render.

// -----------------------------------------------------------------------------
// Deterministic mock data
// -----------------------------------------------------------------------------

// Deterministic pseudo-random so stories are stable across reloads.
function seeded(n: number) {
  const x = Math.sin(n + 1) * 10000;
  return x - Math.floor(x);
}

const TRACE_NAMES = [
  "checkout-agent",
  "retrieval-pipeline",
  "summarizer",
  "qa-bot",
  "classification-job",
  "embedding-batch",
  "rerank-step",
  "guardrail-eval",
];
const ENVIRONMENTS = ["production", "staging", "development"];
const USER_IDS = ["alice@acme.io", "bob@acme.io", "carol@acme.io", "system"];
const TRACE_TAG_POOL = [
  ["production", "rag"],
  ["staging"],
  [],
  ["experimental", "latency-sensitive", "reviewed"],
  ["regression"],
];

// Row type mirrors TracesTableRow (the load-bearing fields). Keeping the same
// value *types* per accessor is what makes the DataTable cell branch fire
// identically to production (string `name`, numeric `latency`, Date `timestamp`,
// Decimal `totalCost`, parsed-object input/output, etc.).
type TraceRow = {
  id: string;
  timestamp: Date;
  name: string;
  input: unknown;
  output: unknown;
  metadata: unknown;
  levelCounts: {
    errorCount: number;
    warningCount: number;
    debugCount: number;
    defaultCount: number;
  };
  latency: number;
  usage: {
    inputUsage: number;
    outputUsage: number;
    totalUsage: number;
  };
  tokenDetails: Record<string, number>;
  totalCost: Decimal;
  costDetails: Record<string, number>;
  environment: string;
  tags: string[];
  userId: string;
  observationCount: number;
};

function makeTraceRow(index: number): TraceRow {
  const name = TRACE_NAMES[index % TRACE_NAMES.length]!;
  const environment = ENVIRONMENTS[index % ENVIRONMENTS.length]!;
  const baseTime = Date.parse("2026-06-23T09:00:00.000Z");
  const timestamp = new Date(baseTime - index * 137_000);
  const inputUsage = Math.round(200 + seeded(index * 3) * 4000);
  const outputUsage = Math.round(100 + seeded(index * 4) * 2000);
  const totalUsage = inputUsage + outputUsage;
  const inputCost = Number((seeded(index * 2) * 0.18).toFixed(6));
  const outputCost = Number((seeded(index * 6) * 0.22).toFixed(6));
  return {
    id: `trace-${(index + 1).toString().padStart(5, "0")}-${Math.floor(
      seeded(index) * 1e6,
    )
      .toString(16)
      .padStart(5, "0")}`,
    timestamp,
    name,
    // Parsed JS objects (NOT pre-stringified) — IOTableCell stringifies/renders
    // them itself via JSONView, exactly like the real input/output cells.
    input: {
      query: `${name} request #${index + 1}`,
      environment,
      options: { stream: index % 2 === 0, topK: 8 },
    },
    output: {
      status: index % 7 === 0 ? "error" : "success",
      tokens: totalUsage,
      citations: ["doc-12", "doc-87", "doc-204"],
    },
    metadata: {
      release: `v1.${index % 9}.0`,
      region: index % 2 === 0 ? "us-east-1" : "eu-west-1",
    },
    levelCounts: {
      errorCount: index % 7 === 0 ? 1 + (index % 3) : 0,
      warningCount: index % 4 === 0 ? 2 : 0,
      debugCount: index % 3 === 0 ? 5 : 0,
      defaultCount: 10 + (index % 12),
    },
    latency: Number((0.2 + seeded(index) * 18).toFixed(3)),
    usage: { inputUsage, outputUsage, totalUsage },
    tokenDetails: { input: inputUsage, output: outputUsage, total: totalUsage },
    totalCost: new Decimal(inputCost + outputCost),
    costDetails: {
      input: inputCost,
      output: outputCost,
      total: inputCost + outputCost,
    },
    environment,
    tags: TRACE_TAG_POOL[index % TRACE_TAG_POOL.length]!,
    userId: USER_IDS[index % USER_IDS.length]!,
    observationCount: Math.round(1 + seeded(index * 5) * 40),
  };
}

// Enough rows to exercise multi-page pagination; cheap to build, all in-memory.
const TRACE_ROWS: TraceRow[] = Array.from({ length: 60 }, (_, i) =>
  makeTraceRow(i),
);

// Small loaded slice reused by the data-state and selection stories.
function loadedTraceData(count = 20): AsyncTableData<TraceRow[]> {
  return {
    isLoading: false,
    isError: false,
    data: TRACE_ROWS.slice(0, count),
  };
}

// -----------------------------------------------------------------------------
// Traces columns — faithful copy of the real Traces column structure
// -----------------------------------------------------------------------------
// Mirrors the visible-by-default Traces columns. The action/selection
// cells use the standalone visual components (see FIDELITY GOAL note). The IO
// cells use the same IOTableCell variants. Single-line text versus the JSON
// preview comes from the row's resolved height: below Medium it is one line,
// at Medium and above it is the preview. A drag uses that same height.

function StoryTraceInputCell({
  data,
  loading = false,
}: {
  data?: TraceRow["input"];
  loading?: boolean;
}) {
  const live = useRowHeightRendering();
  const singleLine = live?.compact ?? false;
  return loading ? (
    <IOTableCell
      isLoading
      singleLine={singleLine}
      renderMediaReference={renderMediaReference}
    />
  ) : (
    <IOTableCell
      data={data}
      singleLine={singleLine}
      enableExpandOnHover={singleLine}
      renderMediaReference={renderMediaReference}
    />
  );
}

function buildTraceColumns(
  rowHeight: RowHeight,
): LangfuseColumnDef<TraceRow>[] {
  const rendering = resolveRowHeightRendering({ preset: rowHeight });
  const singleLine = rendering.compact;
  return [
    {
      // Row-selection checkbox column (each real table authors its own; the
      // Traces table injects `selectActionColumn` here). Same 30px width slot.
      accessorKey: "select",
      id: "select",
      size: 30,
      enableSorting: false,
      isFixedPosition: true,
      header: ({ table }) => (
        <Checkbox
          checked={
            table.getIsAllPageRowsSelected()
              ? true
              : table.getIsSomePageRowsSelected()
                ? "indeterminate"
                : false
          }
          onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
          aria-label="Select all rows on this page"
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          checked={row.getIsSelected()}
          onCheckedChange={(value) => row.toggleSelected(!!value)}
          aria-label="Select row"
        />
      ),
    },
    createDateTableColumn<TraceRow>({
      accessorKey: "timestamp",
      header: "Timestamp",
      size: 150,
      enableSorting: true,
    }),
    createTextTableColumn<TraceRow>({
      accessorKey: "name",
      header: "Name",
      size: 150,
      enableSorting: true,
    }),
    {
      accessorKey: "input",
      header: "Input",
      id: "input",
      size: 400,
      cellBackground: "gray",
      loadingCell: () => <StoryTraceInputCell loading />,
      cell: ({ row }) => <StoryTraceInputCell data={row.original.input} />,
    },
    createIOTableColumn<TraceRow>({
      accessorKey: "output",
      header: "Output",
      size: 400,
      singleLine,
      enableExpandOnHover: true,
      variant: "output",
    }),
    {
      accessorKey: "levelCounts",
      id: "levelCounts",
      header: "Observation Levels",
      size: 150,
      loadingCell: <div className="bg-skeleton h-4 w-1/2 rounded-md" />,
      cell: ({ row }) => {
        const value = row.original.levelCounts;
        const counts: LevelCount[] = Object.entries(value).map(
          ([level, count]) => ({
            level: formatAsLabel(level),
            count,
            symbol: LevelSymbols[formatAsLabel(level)],
          }),
        );
        return <LevelCountsDisplay counts={counts} />;
      },
    },
    {
      accessorKey: "latency",
      id: "latency",
      header: "Latency",
      size: 100,
      enableSorting: true,
      loadingCell: <div className="bg-skeleton h-4 w-1/2 rounded-md" />,
      cell: ({ row }) => {
        const value = row.original.latency;
        return value !== undefined ? (
          <span className="text-nowrap">{formatIntervalSeconds(value)}</span>
        ) : undefined;
      },
    },
    createTokenUsageTableColumn<TraceRow, TraceRow["usage"]>({
      id: "tokens",
      accessorFn: (row) => row.usage,
      header: "Tokens",
      size: 180,
      enableSorting: true,
      getCell: (value, { row }) => {
        if (!value?.inputUsage && !value?.outputUsage && !value?.totalUsage) {
          return undefined;
        }

        return {
          type: "usage",
          inputUsage: Number(value.inputUsage),
          outputUsage: Number(value.outputUsage),
          totalUsage: Number(value.totalUsage),
          details: row.original.tokenDetails,
        };
      },
    }),
    {
      accessorKey: "totalCost",
      id: "totalCost",
      header: "Total Cost",
      size: 130,
      loadingCell: <div className="bg-skeleton h-4 w-1/2 rounded-md" />,
      cell: ({ row }) => {
        const cost = row.original.totalCost;
        return cost != null ? (
          <BreakdownTooltip details={row.original.costDetails} isCost>
            <div className="flex items-center gap-1">
              {cost ? (
                <span>{formatUsd(cost.toNumber())}</span>
              ) : (
                <span>-</span>
              )}
              <InfoIcon size="sm" />
            </div>
          </BreakdownTooltip>
        ) : null;
      },
      enableSorting: true,
    },
    {
      accessorKey: "environment",
      header: "Environment",
      id: "environment",
      size: 150,
      loadingCell: <div className="bg-skeleton h-5 w-16 shrink-0 rounded-sm" />,
      cell: ({ row }) => {
        const value = row.original.environment;
        return value ? <Badge color="filled" size="md" text={value} /> : null;
      },
    },
    createTagsTableColumn<TraceRow>({
      accessorKey: "tags",
      header: "Tags",
      size: 150,
      headerTooltip: {
        description: "Group traces with tags.",
        href: "https://langfuse.com/docs/observability/features/tags",
      },
      shouldWrap: !singleLine,
    }),
    createIOTableColumn<TraceRow>({
      accessorKey: "metadata",
      header: "Metadata",
      size: 400,
      singleLine,
      enableExpandOnHover: true,
    }),
    createIdTableColumn<TraceRow>({
      accessorKey: "userId",
      header: "User",
      size: 150,
      // Default-hidden in the real table; seeds the Columns drawer unchecked.
      defaultHidden: true,
      enableSorting: true,
    }),
    createIdTableColumn<TraceRow>({
      accessorKey: "id",
      header: "Trace ID",
      size: 90,
      defaultHidden: true,
      enableSorting: true,
    }),
    createDropdownTableColumn<TraceRow, string>({
      id: "action",
      accessorFn: (row) => row.id,
      header: "Action",
      size: 70,
      isFixedPosition: true,
      getMenuItems: () => [
        {
          type: "item",
          id: "delete",
          title: "Delete trace",
          icon: Trash,
          variant: "destructive",
          onClick: () => {},
        },
      ],
    }),
  ];
}

// -----------------------------------------------------------------------------
// Plain columns (simple data-state / pagination stories)
// -----------------------------------------------------------------------------
// A lightweight subset reusing the same faithful cells, for the data-state,
// pagination, and selection stories where the full Traces column set is noise.

const plainColumns: LangfuseColumnDef<TraceRow>[] = [
  createIdTableColumn<TraceRow>({ accessorKey: "id", header: "ID", size: 220 }),
  createTextTableColumn<TraceRow>({
    accessorKey: "name",
    header: "Name",
    enableSorting: true,
    size: 180,
  }),
  createDateTableColumn<TraceRow>({
    accessorKey: "timestamp",
    header: "Timestamp",
    enableSorting: true,
    size: 200,
  }),
  {
    accessorKey: "environment",
    id: "environment",
    header: "Environment",
    size: 130,
    cell: ({ row }) => (
      <Badge color="filled" size="md" text={row.original.environment} />
    ),
  },
  {
    accessorKey: "latency",
    id: "latency",
    header: "Latency",
    enableSorting: true,
    size: 120,
    cell: ({ row }) => (
      <span className="text-nowrap">
        {formatIntervalSeconds(row.original.latency)}
      </span>
    ),
  },
];

// Same plain columns, but the ID column is pinned-left. Pinned cells keep an
// opaque surface that follows row hover and selection states.
const pinnedColumns: LangfuseColumnDef<TraceRow>[] = plainColumns.map((col) =>
  col.id === "id" ? { ...col, isPinnedLeft: true } : col,
);

const rightPinnedColumns: LangfuseColumnDef<TraceRow>[] = plainColumns.map(
  (col) => (col.id === "latency" ? { ...col, isPinnedRight: true } : col),
);

// -----------------------------------------------------------------------------
// Stateful async wrapper (emulates server pagination without a backend)
// -----------------------------------------------------------------------------
// This is the one place a custom render function is genuinely warranted: the
// pagination stories need live page state + a simulated request latency, which
// args cannot express. Kept minimal and typed.

type PaginationMode = "offset" | "cursor" | "none";

function useAsyncPagedData<TRow>({
  rows,
  pageSize,
  mode,
  latencyMs = 450,
}: {
  rows: TRow[];
  pageSize: number;
  mode: PaginationMode;
  latencyMs?: number;
}) {
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize,
  });
  const [isLoading, setIsLoading] = useState(false);

  const slice = useMemo(() => {
    const start = pagination.pageIndex * pagination.pageSize;
    return rows.slice(start, start + pagination.pageSize);
  }, [rows, pagination.pageIndex, pagination.pageSize]);

  // The state updater must stay pure (React may call it twice, e.g. in
  // StrictMode), so it only computes the next state. The emulated "server"
  // latency — flip to loading, then deliver the next page — is scheduled in an
  // effect keyed on `pagination` instead. The ref-guarded timer is cleared on
  // re-run/unmount so a rapid page change never leaks a duplicate timeout.
  const onChange = useCallback<OnChangeFn<PaginationState>>((updater) => {
    setPagination((prev) =>
      typeof updater === "function" ? updater(prev) : updater,
    );
  }, []);

  const didMount = useRef(false);
  useEffect(() => {
    // Skip the initial render: only a real page change emulates a request.
    if (!didMount.current) {
      didMount.current = true;
      return;
    }
    setIsLoading(true);
    const timer = window.setTimeout(() => setIsLoading(false), latencyMs);
    return () => window.clearTimeout(timer);
  }, [pagination, latencyMs]);

  const data: AsyncTableData<TRow[]> = {
    isLoading,
    isError: false,
    data: isLoading ? undefined : slice,
  };

  const totalCount = rows.length;
  const lastPageIndex = Math.ceil(totalCount / pagination.pageSize) - 1;
  const hasNextPage = pagination.pageIndex < lastPageIndex;

  const paginationProp = (() => {
    if (mode === "none") {
      return undefined;
    }
    if (mode === "offset") {
      return {
        totalCount,
        onChange,
        state: pagination,
        options: [10, 20, 50],
      };
    }
    return {
      totalCount: null,
      hasNextPage,
      canJumpPages: false,
      onChange,
      state: pagination,
      options: [10, 20, 50],
    };
  })();

  return { data, paginationProp, pagination };
}

// -----------------------------------------------------------------------------
// Meta
// -----------------------------------------------------------------------------
// DataTable is generic; pin the generic via a thin wrapper so args infer at
// TraceRow (the default `TData = object` generic makes typed columns/data
// unassignable through preview.meta). Typed `preview.meta` / `meta.story`
// metadata is what type-checks every story's args, decorators, and play.
type DataTableDemoProps = Parameters<typeof DataTable<TraceRow, unknown>>[0];

function DataTableDemo(props: DataTableDemoProps) {
  return <DataTable<TraceRow, unknown> {...props} />;
}

const meta = preview.meta({
  component: DataTableDemo,
  parameters: {
    layout: "fullscreen",
  },
  args: {
    tableName: "story-data-table",
    columns: plainColumns,
    data: loadedTraceData(),
    pagination: {
      totalCount: TRACE_ROWS.length,
      onChange: fn(),
      state: { pageIndex: 0, pageSize: 20 },
    },
  },
  decorators: [
    (Story) => (
      <div className="bg-background flex h-screen flex-col p-4">
        <Story />
      </div>
    ),
  ],
});

export default meta;

// -----------------------------------------------------------------------------
// 1. Data states
// -----------------------------------------------------------------------------
// Driven purely by args off the meta defaults — no custom render needed.

export const Default = meta.story({});

export const Loading = meta.story({
  args: {
    data: { isLoading: true, isError: false },
    pagination: {
      totalCount: null,
      onChange: fn(),
      state: { pageIndex: 0, pageSize: 10 },
    },
  },
});

export const Empty = meta.story({
  args: {
    data: { isLoading: false, isError: false, data: [] },
    noResultsMessage: "No traces match the current filters.",
    pagination: {
      totalCount: 0,
      onChange: fn(),
      state: { pageIndex: 0, pageSize: 20 },
    },
  },
});

function ErrorStateStory(props: DataTableDemoProps) {
  const [isRetrying, setIsRetrying] = useState(Boolean(props.isFetching));
  const handleRetry = useCallback(() => {
    setIsRetrying(true);
    props.onRetry?.();
  }, [props]);

  return (
    <DataTableDemo {...props} isFetching={isRetrying} onRetry={handleRetry} />
  );
}

export const Error = meta.story({
  args: {
    data: {
      isLoading: false,
      isError: true,
    },
    errorMessage: "Couldn't load traces",
    onRetry: fn(),
    pagination: {
      totalCount: null,
      onChange: fn(),
      state: { pageIndex: 0, pageSize: 10 },
    },
  },
});

export const ErrorRetryTest = meta.story({
  name: "(Test) Error State Retry",
  args: {
    data: {
      isLoading: false,
      isError: true,
    },
    errorMessage: "Couldn't load traces",
    errorDescription: "Please narrow your request.",
    onRetry: fn(),
    peekView: {
      itemType: "TRACE",
      closePeek: fn(),
      tableName: "story-error-state",
      isV4: true,
    },
    pagination: {
      totalCount: null,
      onChange: fn(),
      state: { pageIndex: 0, pageSize: 10 },
    },
  },
  render: (args) => <ErrorStateStory {...args} />,
  play: async ({ args, canvas, canvasElement }) => {
    const status = canvas.getByRole("status");
    expect(status).toHaveTextContent("Couldn't load traces");
    expect(status).toHaveTextContent("Please narrow your request.");
    expect(canvasElement.querySelectorAll(".bg-skeleton")).toHaveLength(0);

    const retryButton = canvas.getByRole("button", { name: "Retry" });
    expect(retryButton).toBeEnabled();
    await fireEvent.click(retryButton);
    expect(args.onRetry).toHaveBeenCalledOnce();
    expect(canvas.getByRole("button", { name: "Retry" })).toBeDisabled();
  },
});

// -----------------------------------------------------------------------------
// 2. Pinned column
// -----------------------------------------------------------------------------
// The ID column is pinned-left; the sticky cell keeps an opaque background while
// the rest of the row scrolls horizontally underneath it.

export const WithPinnedColumn = meta.story({
  args: {
    tableName: "story-pinned-column",
    columns: pinnedColumns,
  },
});

export const WithRightPinnedColumn = meta.story({
  args: {
    tableName: "story-right-pinned-column",
    columns: rightPinnedColumns,
  },
});

// -----------------------------------------------------------------------------
// 3. Row selection (authored checkbox column + stateful selection)
// -----------------------------------------------------------------------------
// The selection checkbox column is NOT part of DataTable — each table authors
// its own. This needs live selection state, so it uses a small typed wrapper.

const selectionColumns: LangfuseColumnDef<TraceRow>[] = [
  {
    accessorKey: "select",
    id: "select",
    header: ({ table }) => (
      <Checkbox
        checked={
          table.getIsAllPageRowsSelected()
            ? true
            : table.getIsSomePageRowsSelected()
              ? "indeterminate"
              : false
        }
        onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
        aria-label="Select all rows on this page"
      />
    ),
    size: 40,
    enableSorting: false,
    isFixedPosition: true,
    isPinnedLeft: true,
    cell: ({ row }) => (
      <Checkbox
        checked={row.getIsSelected()}
        onCheckedChange={(value) => row.toggleSelected(!!value)}
        aria-label="Select row"
      />
    ),
  },
  ...plainColumns,
];

function RowSelectionStory() {
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const selectedCount = Object.values(rowSelection).filter(Boolean).length;

  return (
    <div className="flex h-full flex-col">
      <div className="text-muted-foreground mb-2 text-sm">
        {selectedCount} row{selectedCount === 1 ? "" : "s"} selected
      </div>
      <DataTable<TraceRow, unknown>
        tableName="story-row-selection"
        columns={selectionColumns}
        data={loadedTraceData()}
        rowSelection={rowSelection}
        setRowSelection={setRowSelection}
        pagination={{
          totalCount: 20,
          onChange: fn(),
          state: { pageIndex: 0, pageSize: 20 },
        }}
      />
    </div>
  );
}

export const WithRowSelection = meta.story({
  render: () => <RowSelectionStory />,
});

// -----------------------------------------------------------------------------
// 4. Pagination variants
// -----------------------------------------------------------------------------

function PaginationStory({ mode }: { mode: PaginationMode }) {
  const { data, paginationProp } = useAsyncPagedData<TraceRow>({
    rows: TRACE_ROWS,
    pageSize: 10,
    mode,
  });
  return (
    <DataTable
      tableName={`story-pagination-${mode}`}
      columns={plainColumns}
      data={data}
      pagination={paginationProp}
    />
  );
}

export const OffsetPagination = meta.story({
  render: () => <PaginationStory mode="offset" />,
});

export const CursorPagination = meta.story({
  render: () => <PaginationStory mode="cursor" />,
});

export const NoPagination = meta.story({
  render: () => <PaginationStory mode="none" />,
});

// Split-pane tables (trace/observation Scores) are often ~400px while the
// viewport is still lg, which used to wrap nav buttons off the page label.
export const NarrowPane = meta.story({
  render: () => (
    <div className="w-[400px] overflow-hidden rounded-md border">
      <PaginationStory mode="offset" />
    </div>
  ),
});

// -----------------------------------------------------------------------------
// 5. Density variants (faithful Traces columns)
// -----------------------------------------------------------------------------
// Discrete state stories per density. These use fixed variant props (rowHeight /
// cellPadding) and expose NO args to customize them — they show one defined
// state each, matching the production tables:
//   - Dense:       rowHeight "s" + compact, the real Traces default.
//   - Comfortable: rowHeight "m" + comfortable, expanded IO cells.

// One full page of rows. `manualPagination` is on (server-driven), so TanStack
// does not slice; the footer reflects these props verbatim. Keep data length,
// pageSize, and totalCount equal so the footer reads a truthful "1 - 10 of 10".
const TRACES_PAGE_SIZE = 10;
const tracesPagination = {
  totalCount: TRACES_PAGE_SIZE,
  onChange: fn(),
  state: { pageIndex: 0, pageSize: TRACES_PAGE_SIZE },
};

function TracesTable({
  tableName,
  rowHeight,
  cellPadding,
}: {
  tableName: string;
  rowHeight: RowHeight;
  cellPadding?: "compact" | "comfortable" | "none";
}) {
  const columns = useMemo(() => buildTraceColumns(rowHeight), [rowHeight]);
  const [orderBy, setOrderBy] = useState<OrderByState>({
    column: "timestamp",
    order: "DESC",
  });
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [columnVisibility, setColumnVisibility] = useState(() => {
    const initial: Record<string, boolean> = {};
    for (const col of columns) {
      if (col.defaultHidden && col.id) initial[col.id] = false;
    }
    return initial;
  });

  return (
    <DataTable<TraceRow, unknown>
      tableName={tableName}
      columns={columns}
      data={loadedTraceData(TRACES_PAGE_SIZE)}
      pagination={tracesPagination}
      orderBy={orderBy}
      setOrderBy={setOrderBy}
      rowSelection={rowSelection}
      setRowSelection={setRowSelection}
      columnVisibility={columnVisibility}
      onColumnVisibilityChange={setColumnVisibility}
      rowHeight={rowHeight}
      cellPadding={cellPadding}
    />
  );
}

export const Dense = meta.story({
  render: () => (
    <TracesTable tableName="story-dense" rowHeight="s" cellPadding="compact" />
  ),
});

export const Comfortable = meta.story({
  render: () => (
    <TracesTable
      tableName="story-comfortable"
      rowHeight="m"
      cellPadding="comfortable"
    />
  ),
});

const LONG_IO_TRACE_ROW: TraceRow = {
  ...makeTraceRow(0),
  id: "trace-long-io-content",
  input: {
    request: "dataset-item-input",
    messages: Array.from({ length: 24 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: `Message ${index + 1}: ${"This is deliberately long JSON content to verify that the fixed-height IO cell retains its vertical scrollbar. ".repeat(3)}`,
    })),
  },
  output: {
    result: "dataset-item-output",
    details: Object.fromEntries(
      Array.from({ length: 24 }, (_, index) => [
        `field-${index + 1}`,
        `Value ${index + 1}: ${"long output content ".repeat(8)}`,
      ]),
    ),
  },
  metadata: Object.fromEntries(
    Array.from({ length: 24 }, (_, index) => [
      `metadata-${index + 1}`,
      `value-${index + 1}`,
    ]),
  ),
};

function LongIOContentStory() {
  const columns = useMemo(() => buildTraceColumns("l"), []);
  return (
    <DataTable<TraceRow, unknown>
      tableName="story-long-io-content"
      columns={columns}
      data={{
        isLoading: false,
        isError: false,
        data: [LONG_IO_TRACE_ROW],
      }}
      pagination={{
        totalCount: 1,
        onChange: fn(),
        state: { pageIndex: 0, pageSize: 1 },
      }}
      rowHeight="l"
      cellPadding="comfortable"
    />
  );
}

export const LongIOContent = meta.story({
  render: () => <LongIOContentStory />,
});

// -----------------------------------------------------------------------------
// 6. Density matrix (design showcase)
// -----------------------------------------------------------------------------
// Renders the same faithful Traces columns at all three row heights side by side
// so density/alignment differences are visible at a glance. Per the storybook
// skill, a variant-showcase story renders the component multiple times with
// predefined props and exposes no args + no play function.

const densityData: AsyncTableData<TraceRow[]> = {
  isLoading: false,
  isError: false,
  data: TRACE_ROWS.slice(0, 6),
};

function DensityPanel({ rowHeight }: { rowHeight: RowHeight }) {
  const label = { s: "Small (h-7)", m: "Medium (h-24)", l: "Large (h-64)" }[
    rowHeight
  ];
  const columns = useMemo(() => buildTraceColumns(rowHeight), [rowHeight]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="text-muted-foreground mb-1 text-xs font-bold">
        rowHeight = {rowHeight} — {label}
      </div>
      <div className="flex min-h-0 flex-1 flex-col border">
        <DataTable<TraceRow, unknown>
          tableName={`story-density-${rowHeight}`}
          columns={columns}
          data={densityData}
          rowHeight={rowHeight}
        />
      </div>
    </div>
  );
}

export const DensityMatrix = meta.story({
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div className="bg-background flex h-screen flex-col gap-4 p-4">
        <Story />
      </div>
    ),
  ],
  render: () => (
    <>
      <DensityPanel rowHeight="s" />
      <DensityPanel rowHeight="m" />
      <DensityPanel rowHeight="l" />
    </>
  ),
});

// -----------------------------------------------------------------------------
// 7. Grouped headers (two-row header path)
// -----------------------------------------------------------------------------
// Exercises the otherwise-dead `shouldRenderGroupHeaders` path (no production
// caller passes it) with a grouped "Scores" / "Cost & usage" two-row header on
// top of the faithful Traces columns. Fixed predefined props, no args.

function buildGroupedColumns(
  rowHeight: RowHeight,
): LangfuseColumnDef<TraceRow>[] {
  const base = buildTraceColumns(rowHeight);
  const groupedScores: LangfuseColumnDef<TraceRow> = {
    accessorKey: "scoresGroup",
    id: "scoresGroup",
    header: "Scores",
    columns: [
      createNumberTableColumn<TraceRow>({
        accessorKey: "observationCount",
        header: "Observations",
        size: 110,
        formatter: (value) =>
          formatNumber(value, {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
          }),
      }),
      {
        accessorKey: "latency",
        id: "latencyScore",
        header: "Latency (s)",
        size: 110,
        cell: ({ row }) => row.original.latency.toFixed(2),
      },
    ] satisfies LangfuseColumnDef<TraceRow>[],
  };
  const groupedUsage: LangfuseColumnDef<TraceRow> = {
    accessorKey: "usageGroup",
    id: "usageGroup",
    header: "Cost & usage",
    columns: [
      createNumberTableColumn<TraceRow>({
        id: "totalCostGrouped",
        accessorFn: (row) => row.totalCost.toNumber(),
        header: "Cost (USD)",
        size: 110,
        formatter: (value) => formatUsd(value),
      }),
      createNumberTableColumn<TraceRow>({
        id: "totalTokensGrouped",
        accessorFn: (row) => row.usage.totalUsage,
        header: "Tokens",
        size: 100,
        formatter: (value) =>
          formatNumber(value, {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
          }),
      }),
    ] satisfies LangfuseColumnDef<TraceRow>[],
  };
  // place groups just before the action column (last entry)
  return [...base.slice(0, -1), groupedScores, groupedUsage, base.at(-1)!];
}

function GroupedHeadersStory() {
  const rowHeight: RowHeight = "m";
  const columns = useMemo(() => buildGroupedColumns(rowHeight), [rowHeight]);
  const [orderBy, setOrderBy] = useState<OrderByState>({
    column: "timestamp",
    order: "DESC",
  });
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [columnVisibility, setColumnVisibility] = useState(() => {
    const initial: Record<string, boolean> = {};
    for (const col of columns) {
      if (col.defaultHidden && col.id) initial[col.id] = false;
    }
    return initial;
  });

  return (
    <DataTable<TraceRow, unknown>
      tableName="story-grouped-headers"
      columns={columns}
      data={loadedTraceData(10)}
      pagination={tracesPagination}
      orderBy={orderBy}
      setOrderBy={setOrderBy}
      rowSelection={rowSelection}
      setRowSelection={setRowSelection}
      columnVisibility={columnVisibility}
      onColumnVisibilityChange={setColumnVisibility}
      rowHeight={rowHeight}
      cellPadding="compact"
      shouldRenderGroupHeaders
    />
  );
}

export const WithGroupedHeaders = meta.story({
  render: () => <GroupedHeadersStory />,
});

// -----------------------------------------------------------------------------
// 8. Folder rows (faithful Prompts table — design showcase)
// -----------------------------------------------------------------------------
// Reproduces features/prompts/components/prompts-table.tsx cell-for-cell:
//   - cellPadding="comfortable" (the Prompts one-off override at prompts-table.tsx:482)
//   - Name column: folder rows use the folder key column (TextLink + Folder
//     icon); prompt rows use TextLink to the prompt.
//   - Versions/Type: folder rows render null -> empty cells (column rhythm
//     visibly breaks between folder and prompt rows, as in production).
//   - "Latest Version Created At": LocalIsoDate, null on folder rows.
//   - "Number of Observations (7d)": TextLink wrapping the count (0 still links),
//     with the real Skeleton fallback shape (h-3 w-1/2).
//   - Tags: real TagList in the `flex gap-x-1 gap-y-1` wrapper; folder rows
//     render the `h-6` spacer.
//   - Actions: ghost icon button(s) — folder rows duplicate+delete, prompt rows
//     delete — matching the real Actions column slot.

type PromptRow = {
  id: string;
  name: string;
  fullPath: string;
  type: "folder" | "text" | "chat";
  version?: number;
  createdAt?: Date;
  numberOfObservations?: number;
  tags?: string[];
};

const PROMPT_ROWS: PromptRow[] = [
  {
    id: "folder-checkout",
    name: "checkout",
    fullPath: "checkout",
    type: "folder",
  },
  {
    id: "folder-retrieval",
    name: "retrieval",
    fullPath: "retrieval",
    type: "folder",
  },
  {
    id: "chat-summarizer",
    name: "summarizer",
    fullPath: "summarizer",
    type: "chat",
    version: 12,
    createdAt: new Date("2026-06-21T14:30:00.000Z"),
    numberOfObservations: 18432,
    tags: ["production", "rag", "reviewed"],
  },
  {
    id: "text-intent-classifier",
    name: "intent-classifier",
    fullPath: "intent-classifier",
    type: "text",
    version: 3,
    createdAt: new Date("2026-06-20T09:12:00.000Z"),
    numberOfObservations: 0,
    tags: ["staging"],
  },
  {
    id: "text-guardrail-eval",
    name: "guardrail-eval",
    fullPath: "guardrail-eval",
    type: "text",
    version: 7,
    createdAt: new Date("2026-06-19T22:05:00.000Z"),
    numberOfObservations: 944,
    tags: [],
  },
  {
    id: "chat-rerank-step",
    name: "rerank-step",
    fullPath: "rerank-step",
    type: "chat",
    version: 1,
    createdAt: new Date("2026-06-18T11:48:00.000Z"),
    numberOfObservations: 27,
    tags: ["experimental", "latency-sensitive"],
  },
];

const promptColumns: LangfuseColumnDef<PromptRow>[] = [
  createFolderKeyTableColumn<PromptRow>({
    accessorKey: "name",
    header: "Name",
    enableSorting: true,
    size: 250,
    getCell: (name, { row }) => {
      if (!name) return undefined;
      const { type, fullPath } = row.original;
      if (type === "folder") {
        return { type: "folder", name, onClick: () => undefined };
      }

      return {
        type: "link",
        props: {
          path: `/prompts/${encodeURIComponent(fullPath)}`,
          value: name,
          title: fullPath,
        },
      };
    },
  }),
  {
    accessorKey: "version",
    header: "Versions",
    id: "version",
    enableSorting: true,
    size: 70,
    cell: ({ row }) =>
      row.original.type === "folder" ? null : row.original.version,
  },
  {
    accessorKey: "type",
    header: "Type",
    id: "type",
    enableSorting: true,
    size: 60,
  },
  {
    accessorKey: "createdAt",
    header: "Latest Version Created At",
    id: "createdAt",
    enableSorting: true,
    size: 200,
    cell: ({ row }) => {
      if (row.original.type === "folder") return null;
      const preparedDate = buildLocalIsoDatePresentation({
        date: row.original.createdAt,
      });

      return preparedDate ? (
        <span title={preparedDate.title}>{preparedDate.display}</span>
      ) : null;
    },
  },
  createLinkTableColumn<PromptRow, number>({
    accessorKey: "numberOfObservations",
    header: "Number of Observations (7d)",
    size: 170,
    getCell: (count, { row }) => {
      if (row.original.type === "folder") return undefined;
      if (count == null) return { type: "loading" };
      return {
        type: "link",
        props: { path: "/observations", value: count.toLocaleString() },
      };
    },
  }),
  {
    accessorKey: "tags",
    header: "Tags",
    id: "tags",
    enableSorting: true,
    size: 120,
    cell: ({ row }) => {
      // height h-6 to keep folder & prompt rows the same height (real table).
      if (row.original.type === "folder") return <div className="h-6" />;
      const tags = row.original.tags ?? [];
      // Real Tags cell renders TagManager (no-access path) -> TagList inside a
      // `flex gap-x-1 gap-y-1` wrapper; reuse the same wrapper + TagList.
      return (
        <div className="flex gap-x-1 gap-y-1">
          <TagList selectedTags={tags} isLoading={false} viewOnly />
        </div>
      );
    },
    enableHiding: true,
  },
  {
    accessorKey: "id",
    id: "actions",
    header: "Actions",
    size: 70,
    enableSorting: false,
    cell: ({ row }) => {
      if (row.original.type === "folder") {
        return (
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Duplicate folder"
            >
              <Copy size="sm" color="default" />
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="Delete folder">
              <Trash size="sm" color="default" />
            </Button>
          </div>
        );
      }
      return (
        <Button variant="ghost" size="icon-xs" aria-label="Delete prompt">
          <Trash size="sm" color="default" />
        </Button>
      );
    },
  },
];

function FolderRowsStory() {
  const { data, paginationProp } = useAsyncPagedData<PromptRow>({
    rows: PROMPT_ROWS,
    pageSize: 20,
    mode: "offset",
  });
  const [orderBy, setOrderBy] = useState<OrderByState>({
    column: "createdAt",
    order: "DESC",
  });

  return (
    <DataTable<PromptRow, unknown>
      tableName="story-folder-rows"
      columns={promptColumns}
      data={data}
      pagination={paginationProp}
      orderBy={orderBy}
      setOrderBy={setOrderBy}
      rowHeight="s"
      // The real Prompts table sets comfortable density (prompts-table.tsx:482).
      cellPadding="comfortable"
    />
  );
}

export const WithFolderRows = meta.story({
  render: () => <FolderRowsStory />,
});

// -----------------------------------------------------------------------------
// 9. Inline icon cells (alignment regression harness)
// -----------------------------------------------------------------------------
// Trailing/leading icons next to cell text are a supported pattern (the
// "Provided Model Name" create-affordance, ListTree source links, folder rows).
// They must NOT shift the text baseline relative to plain rows. This story puts
// every variant in one column so any vertical-alignment regression is obvious:
//   - plain IdTableCell (no icon)
//   - IdTableCell + trailing PlusCircle — mirrors features/models
//     ProvidedModelNameCell: the name is wrapped in `inline-flex items-center`
//     with the icon as a `shrink-0` adornment, so it lands on the same baseline
//     as the no-icon rows.
//   - TextLink with a leading icon (ListTree)
//   - Folder link (Folder icon)
// A second plain-text column shows the row stays aligned across the table.

type IconCellRow = {
  id: string;
  name: string;
  kind: "plain" | "createModel" | "link" | "folder";
  detail: string;
};

const ICON_CELL_ROWS: IconCellRow[] = [
  { id: "1", name: "gpt-4o-mini", kind: "plain", detail: "resolved" },
  { id: "2", name: "gpt-3.5-turbo", kind: "createModel", detail: "unmatched" },
  {
    id: "3",
    name: "claude-3-5-sonnet",
    kind: "createModel",
    detail: "unmatched",
  },
  {
    id: "4",
    name: "text-embedding-3-large",
    kind: "plain",
    detail: "resolved",
  },
  { id: "5", name: "obs-7c1f-typography", kind: "link", detail: "source" },
  { id: "6", name: "shared-prompts", kind: "folder", detail: "folder" },
  {
    id: "7",
    name: "gpt-4.1-judge-pipeline",
    kind: "createModel",
    detail: "unmatched",
  },
];

const iconCellColumns: LangfuseColumnDef<IconCellRow>[] = [
  {
    accessorKey: "name",
    id: "name",
    header: "Provided Model Name",
    size: 260,
    cell: ({ row }) => {
      const { name, kind } = row.original;
      switch (kind) {
        case "createModel":
          // Faithful to ProvidedModelNameCell: same IdTableCell + trailing
          // icon, in a native <button> trigger (keyboard-activatable).
          return (
            <button
              type="button"
              className="inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1 text-left"
            >
              <IdTableCell value={name} />
              <PlusCircle size="base" />
            </button>
          );
        case "link":
          return (
            <a
              className="text-link hover:text-link-hover inline-flex max-w-full items-center gap-1 align-middle text-xs leading-normal font-bold"
              href="#"
              title={name}
            >
              <ListTree size="base" />
              <span className="truncate">{name}</span>
            </a>
          );
        case "folder":
          return (
            <button
              type="button"
              className="text-link hover:text-link-hover inline-flex max-w-full items-center gap-1 align-middle text-xs leading-normal font-bold"
              title={name}
            >
              <Folder size="base" />
              <span className="truncate">{name}</span>
            </button>
          );
        case "plain":
          return (
            <span className="inline-flex max-w-full min-w-0 items-center">
              <IdTableCell value={name} />
            </span>
          );
      }
    },
  },
  createTextTableColumn<IconCellRow>({
    accessorKey: "detail",
    header: "Status",
    size: 120,
  }),
];

function InlineIconCellsStory() {
  const data: AsyncTableData<IconCellRow[]> = {
    isLoading: false,
    isError: false,
    data: ICON_CELL_ROWS,
  };
  return (
    <DataTable<IconCellRow, unknown>
      tableName="story-inline-icon-cells"
      columns={iconCellColumns}
      data={data}
      rowHeight="s"
    />
  );
}

export const WithInlineIconCells = meta.story({
  render: () => <InlineIconCellsStory />,
});

export const EmptyMessageStaysCentered = Empty.extend({
  name: "(Test) Empty Message Stays Centered After Horizontal Scroll",
  args: {
    columns: [
      {
        accessorKey: "trace",
        id: "trace",
        header: "Trace",
        columns: plainColumns,
      },
    ],
    shouldRenderGroupHeaders: true,
    columnVisibility: { environment: false },
  },
  render: (args) => (
    <div className="w-[400px] overflow-hidden">
      <DataTableDemo {...args} />
    </div>
  ),
  play: async ({ canvas }) => {
    const viewport = canvas.getByRole("table").parentElement;
    if (!viewport) throw new globalThis.Error("Expected a table viewport");
    const message = canvas.getByText("No traces match the current filters.");
    const bounds = viewport.getBoundingClientRect();
    const center = bounds.left + bounds.width / 2;

    viewport.scrollLeft = viewport.scrollWidth;
    expect(viewport.scrollLeft).toBeGreaterThan(0);

    const rect = message.getBoundingClientRect();
    expect(Math.abs(rect.left + rect.width / 2 - center)).toBeLessThan(8);
  },
});

export const PaginationControlsStayGrouped = meta.story({
  name: "(Test) Pagination Controls Stay Grouped",
  render: () => (
    <div className="w-[400px] overflow-hidden">
      <PaginationStory mode="offset" />
    </div>
  ),
  play: async ({ canvas }) => {
    const pageInput = await canvas.findByRole("spinbutton");
    const next = canvas.getByRole("button", { name: "Go to next page" });
    const prev = canvas.getByRole("button", { name: "Go to previous page" });

    expect(
      Math.abs(
        pageInput.getBoundingClientRect().top -
          next.getBoundingClientRect().top,
      ),
    ).toBeLessThan(8);
    expect(
      Math.abs(
        prev.getBoundingClientRect().top - next.getBoundingClientRect().top,
      ),
    ).toBeLessThan(8);
    expect(
      canvas.queryByRole("button", { name: "Go to first page" }),
    ).toBeNull();
    expect(
      canvas.queryByRole("button", { name: "Go to last page" }),
    ).toBeNull();
  },
});

export const TestManualIOCellBackground = meta.story({
  name: "(Test) Manual IO Cell Background",
  render: () => (
    <TracesTable
      tableName="story-manual-io-background"
      rowHeight="s"
      cellPadding="compact"
    />
  ),
  play: async ({ canvasElement }) => {
    const headers = Array.from(canvasElement.querySelectorAll("thead th"));
    const inputIndex = headers.findIndex(
      (header) => header.textContent?.trim() === "Input",
    );
    const outputIndex = headers.findIndex(
      (header) => header.textContent?.trim() === "Output",
    );
    const row = canvasElement.querySelector<HTMLTableRowElement>("tbody tr");
    if (!row) throw new globalThis.Error("Row not found");

    await expect(row.cells[inputIndex]).toHaveClass("bg-muted/50");
    await expect(row.cells[outputIndex]).toHaveClass("bg-surface-section");
  },
});

function ResizeProbeCell({ rowIndex }: ResizeProbeCellProps) {
  const rendering = useRowHeightRendering();
  const counts = useRef({ renders: 0, commits: 0 });
  const element = useRef<HTMLSpanElement>(null);
  counts.current.renders += 1;
  useEffect(() => {
    counts.current.commits += 1;
    element.current?.setAttribute(
      "data-commit-count",
      String(counts.current.commits),
    );
  });
  return (
    <span
      ref={element}
      data-testid={`resize-probe-${rowIndex}`}
      data-render-count={counts.current.renders}
    >
      {rendering?.compact ? "compact" : "expanded"}
    </span>
  );
}

const resizeStoryColumns: LangfuseColumnDef<ResizeStoryRow>[] = [
  {
    accessorKey: "mode",
    id: "mode",
    header: "Cell rendering",
    cell: ({ row }) => <ResizeProbeCell rowIndex={row.index} />,
  },
  { accessorKey: "value", header: "Value" },
  { accessorKey: "status", header: "Status" },
];

function RowHeightLifecycleStory({
  rowHeight = "s",
  customRowHeights,
  customRowHeightPx,
  onCustomRowHeightChange,
  initialRowCount = 2,
}: RowHeightLifecycleStoryProps) {
  const [rows, setRows] = useState<ResizeStoryRow[]>(() =>
    [
      { id: "first", value: "First value", status: "Ready", mode: 0 },
      { id: "following", value: "Following value", status: "Ready", mode: 1 },
    ].slice(0, initialRowCount),
  );
  const [loading, setLoading] = useState(false);
  const [showStatus, setShowStatus] = useState(false);
  const [presets, setPresets] = useState(customRowHeights);
  const [heightPx, setHeightPx] = useState<number | undefined>(
    customRowHeightPx ?? undefined,
  );
  const handleValuesRefresh = () => {
    setRows((current) =>
      current.map((row) => ({
        ...row,
        value: `${row.value} loaded`,
      })),
    );
  };
  const handleFirstRowReplacement = () => {
    setRows((current) =>
      current.map((row, index) =>
        index === 0 ? { ...row, id: `${row.id}-replacement` } : row,
      ),
    );
  };
  const handleFollowingRowReplacement = () => {
    setRows((current) =>
      current.map((row, index) =>
        index === 1 ? { ...row, id: `${row.id}-replacement` } : row,
      ),
    );
  };
  const handleFollowingRowAppend = () => {
    setRows((current) => [
      ...current,
      { id: "following", value: "Following value", status: "Ready", mode: 1 },
    ]);
  };
  const handleLoadingToggle = () => setLoading((current) => !current);
  const handleShowStatus = () => setShowStatus(true);
  const handlePresetsRefresh = () =>
    setPresets((current) => current && { ...current });
  const handleHeightCommit = (next: number) => {
    setHeightPx(next);
    onCustomRowHeightChange?.(next);
  };
  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        <Button onClick={handleValuesRefresh}>Refresh values</Button>
        <Button onClick={handleFirstRowReplacement}>Replace first row</Button>
        <Button onClick={handleFollowingRowReplacement}>
          Replace following row
        </Button>
        <Button onClick={handleFollowingRowAppend} disabled={rows.length > 1}>
          Append following row
        </Button>
        <Button onClick={handleLoadingToggle}>
          {loading ? "Finish loading" : "Start loading"}
        </Button>
        <Button onClick={handleShowStatus}>Show status</Button>
        <Button onClick={handlePresetsRefresh}>Refresh presets</Button>
      </div>
      <DataTable<ResizeStoryRow, unknown>
        tableName="story-row-height-lifecycle"
        columns={resizeStoryColumns}
        data={{ isLoading: loading, isError: false, data: rows }}
        columnVisibility={{ status: showStatus }}
        hidePagination
        rowHeight={rowHeight}
        customRowHeights={presets}
        customRowHeightPx={heightPx}
        onCustomRowHeightChange={handleHeightCommit}
      />
    </>
  );
}

const settleResize = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });

async function pointAtResizeHandle(
  handle: HTMLElement,
  type: string,
  clientY: number,
  pointerId = 1,
) {
  fireEvent(
    handle,
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerId,
      clientY,
    }),
  );
  await settleResize();
}

function resizeFrames(canvasElement: HTMLElement, rowIndex: number) {
  return Array.from(
    canvasElement.querySelectorAll<HTMLElement>(
      `tr[data-row-index="${rowIndex}"] [data-row-height]`,
    ),
  );
}

function resizeProbeCounts(canvasElement: HTMLElement, rowIndex: number) {
  const probe = canvasElement.querySelector<HTMLElement>(
    `[data-testid="resize-probe-${rowIndex}"]`,
  );
  if (!probe) throw new globalThis.Error(`Missing row ${rowIndex} probe`);
  return {
    renders: Number(probe.dataset.renderCount),
    commits: Number(probe.dataset.commitCount),
  };
}

function expectResizeHeight(
  canvasElement: HTMLElement,
  rowIndex: number,
  px: number,
) {
  const frames = resizeFrames(canvasElement, rowIndex);
  expect(frames.length).toBeGreaterThan(0);
  for (const frame of frames) expect(frame).toHaveStyle({ height: `${px}px` });
}

export const PixelResizeKeepsCellsMounted = meta.story({
  name: "(Test) Pixel Resize Keeps Cells Mounted",
  args: { rowHeight: "m", onCustomRowHeightChange: fn() },
  render: (args) => <RowHeightLifecycleStory {...args} />,
  play: async ({ canvas, canvasElement }) => {
    await settleResize();
    const before = [0, 1].map((index) =>
      resizeProbeCounts(canvasElement, index),
    );
    const handle = canvas.getByRole("slider", { name: "Row height" });
    await pointAtResizeHandle(handle, "pointerdown", 100);
    for (const y of [101, 108, 116, 124, 140]) {
      await pointAtResizeHandle(handle, "pointermove", y);
    }
    expect(
      [0, 1].map((index) => resizeProbeCounts(canvasElement, index)),
    ).toEqual(before);
    expectResizeHeight(canvasElement, 0, 136);
    expectResizeHeight(canvasElement, 1, 96);
    await pointAtResizeHandle(handle, "pointercancel", 140);
  },
});

export const MediumBoundaryUpdatesOnlyResizedRow = meta.story({
  name: "(Test) Medium Boundary Updates Only Resized Row",
  args: { rowHeight: "s", onCustomRowHeightChange: fn() },
  render: (args) => <RowHeightLifecycleStory {...args} />,
  play: async ({ canvas, canvasElement }) => {
    await settleResize();
    const handle = canvas.getByRole("slider", { name: "Row height" });
    await pointAtResizeHandle(handle, "pointerdown", 0);
    for (const [y, mode] of [
      [68, "expanded"],
      [67, "compact"],
    ] as const) {
      const before = [0, 1].map((index) =>
        resizeProbeCounts(canvasElement, index),
      );
      await pointAtResizeHandle(handle, "pointermove", y);
      expect(canvas.getByTestId("resize-probe-0")).toHaveTextContent(mode);
      expect(canvas.getByTestId("resize-probe-1")).toHaveTextContent("compact");
      expect(resizeProbeCounts(canvasElement, 0)).toEqual({
        renders: before[0].renders + 1,
        commits: before[0].commits + 1,
      });
      expect(resizeProbeCounts(canvasElement, 1)).toEqual(before[1]);
      const after = resizeProbeCounts(canvasElement, 0);
      await pointAtResizeHandle(handle, "pointermove", y);
      expect(resizeProbeCounts(canvasElement, 0)).toEqual(after);
      expect(resizeProbeCounts(canvasElement, 1)).toEqual(before[1]);
    }
    await pointAtResizeHandle(handle, "pointercancel", 67);
  },
});

export const EquivalentRefreshKeepsResizeActive = meta.story({
  name: "(Test) Equivalent Refresh Keeps Resize Active",
  args: {
    rowHeight: "s",
    customRowHeights: {
      s: "h-48",
      m: "h-64",
      l: "h-96",
    } satisfies CustomHeights,
    onCustomRowHeightChange: fn(),
  },
  render: (args) => <RowHeightLifecycleStory {...args} />,
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    const handle = canvas.getByRole("slider", { name: "Row height" });
    const frames = resizeFrames(canvasElement, 0);
    await pointAtResizeHandle(handle, "pointerdown", 0);
    await pointAtResizeHandle(handle, "pointermove", 100);
    for (const button of ["Refresh values", "Refresh presets"]) {
      await userEvent.click(canvas.getByRole("button", { name: button }));
      await settleResize();
      expect(canvas.getByRole("slider", { name: "Row height" })).toBe(handle);
      resizeFrames(canvasElement, 0).forEach((frame, index) =>
        expect(frame).toBe(frames[index]),
      );
      expectResizeHeight(canvasElement, 0, 292);
      expect(canvas.getByTestId("resize-probe-0")).toHaveTextContent(
        "expanded",
      );
    }
    expect(canvas.getByText("First value loaded")).toBeVisible();
    await pointAtResizeHandle(handle, "pointermove", 160);
    expectResizeHeight(canvasElement, 0, 352);
    await pointAtResizeHandle(handle, "pointerup", 160);
    expect(args.onCustomRowHeightChange).toHaveBeenCalledTimes(1);
    expect(args.onCustomRowHeightChange).toHaveBeenCalledWith(352);
  },
});

export const MembershipChangesCancelResize = meta.story({
  name: "(Test) Row Column And Loading Changes Cancel Resize",
  args: { rowHeight: "s", onCustomRowHeightChange: fn() },
  render: (args) => <RowHeightLifecycleStory {...args} />,
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    for (const button of [
      "Replace first row",
      "Show status",
      "Start loading",
    ]) {
      const oldHandle = canvas.getByRole("slider", { name: "Row height" });
      const oldFrames = resizeFrames(canvasElement, 0);
      await pointAtResizeHandle(oldHandle, "pointerdown", 0);
      await pointAtResizeHandle(oldHandle, "pointermove", 100);
      expect(canvas.getByTestId("resize-probe-0")).toHaveTextContent(
        "expanded",
      );
      await userEvent.click(canvas.getByRole("button", { name: button }));
      if (button === "Start loading") {
        expect(oldHandle).not.toBeInTheDocument();
        await userEvent.click(
          canvas.getByRole("button", { name: "Finish loading" }),
        );
      }
      await settleResize();
      const handle = canvas.getByRole("slider", { name: "Row height" });
      if (button !== "Show status") {
        expect(handle).not.toBe(oldHandle);
        expect(resizeFrames(canvasElement, 0)[0]).not.toBe(oldFrames[0]);
      } else {
        expect(resizeFrames(canvasElement, 0)).toHaveLength(
          oldFrames.length + 1,
        );
      }
      expectResizeHeight(canvasElement, 0, 28);
      expect(canvas.getByTestId("resize-probe-0")).toHaveTextContent("compact");
      await pointAtResizeHandle(handle, "pointermove", 160);
      await pointAtResizeHandle(handle, "pointerup", 160);
      expect(args.onCustomRowHeightChange).not.toHaveBeenCalled();
      expectResizeHeight(canvasElement, 0, 28);
    }
  },
});

export const CanceledPointersRestoreRowHeight = meta.story({
  name: "(Test) Canceled Pointers Restore Row Height",
  args: { rowHeight: "s", onCustomRowHeightChange: fn() },
  render: (args) => <RowHeightLifecycleStory {...args} />,
  play: async ({ args, canvas, canvasElement }) => {
    const handle = canvas.getByRole("slider", { name: "Row height" });
    for (const eventType of ["pointercancel", "lostpointercapture"]) {
      await pointAtResizeHandle(handle, "pointerdown", 0);
      await pointAtResizeHandle(handle, "pointermove", 100);
      expectResizeHeight(canvasElement, 0, 128);
      expect(canvas.getByTestId("resize-probe-0")).toHaveTextContent(
        "expanded",
      );
      await pointAtResizeHandle(handle, eventType, 100);
      expectResizeHeight(canvasElement, 0, 28);
      expect(canvas.getByTestId("resize-probe-0")).toHaveTextContent("compact");
      expect(handle).toHaveAttribute("aria-valuenow", "28");
      expect(args.onCustomRowHeightChange).not.toHaveBeenCalled();
      await pointAtResizeHandle(handle, "pointerup", 100);
      expect(args.onCustomRowHeightChange).not.toHaveBeenCalled();
    }
  },
});

export const OverlappingPointersKeepFirstResize = meta.story({
  name: "(Test) Overlapping Pointers Keep First Resize",
  args: { rowHeight: "s", onCustomRowHeightChange: fn() },
  render: (args) => <RowHeightLifecycleStory {...args} />,
  play: async ({ args, canvas, canvasElement }) => {
    const first = canvas.getByRole("slider", { name: "Row height" });
    const second = canvasElement.querySelector<HTMLElement>(
      'tr[data-row-index="1"] [data-row-resize-edge="last"]',
    );
    if (!second) throw new globalThis.Error("Missing second row handle");
    await pointAtResizeHandle(first, "pointerdown", 0, 1);
    await pointAtResizeHandle(first, "pointermove", 100, 1);
    await pointAtResizeHandle(second, "pointerdown", 0, 2);
    await pointAtResizeHandle(second, "pointermove", 200, 2);
    await pointAtResizeHandle(second, "pointerup", 200, 2);
    expect(args.onCustomRowHeightChange).not.toHaveBeenCalled();
    expectResizeHeight(canvasElement, 0, 128);
    expectResizeHeight(canvasElement, 1, 28);
    await pointAtResizeHandle(first, "pointerup", 160, 1);
    expect(args.onCustomRowHeightChange).toHaveBeenCalledTimes(1);
    expect(args.onCustomRowHeightChange).toHaveBeenCalledWith(188);
    expectResizeHeight(canvasElement, 0, 188);
    expectResizeHeight(canvasElement, 1, 188);
  },
});

async function assertLowerHalfHandleRemoval(
  canvasElement: HTMLElement,
  previewed: boolean,
  replaceFollowingRow: () => Promise<void>,
  onCustomRowHeightChange: DataTableDemoProps["onCustomRowHeightChange"],
) {
  const lower = canvasElement.querySelector<HTMLElement>(
    'tr[data-row-index="1"] [data-row-resize-edge="below"]',
  );
  if (!lower) throw new globalThis.Error("Missing lower half handle");
  const frames = resizeFrames(canvasElement, 0);
  await pointAtResizeHandle(lower, "pointerdown", 0);
  if (previewed) await pointAtResizeHandle(lower, "pointermove", 100);
  await replaceFollowingRow();
  await settleResize();
  expect(lower).not.toBeInTheDocument();
  resizeFrames(canvasElement, 0).forEach((frame, index) =>
    expect(frame).toBe(frames[index]),
  );
  expectResizeHeight(canvasElement, 0, 28);
  const probe = canvasElement.querySelector('[data-testid="resize-probe-0"]');
  expect(probe).toHaveTextContent("compact");
  const handle = canvasElement.querySelector<HTMLElement>(
    '[role="slider"][aria-label="Row height"]',
  );
  if (!handle) throw new globalThis.Error("Missing row height slider");
  await pointAtResizeHandle(handle, "pointerdown", 0, 2);
  await pointAtResizeHandle(handle, "pointermove", 48, 2);
  await pointAtResizeHandle(handle, "pointerup", 48, 2);
  expect(onCustomRowHeightChange).toHaveBeenCalledTimes(1);
  expect(onCustomRowHeightChange).toHaveBeenCalledWith(76);
}

export const RemovedLowerHandleReleasesPendingResize = meta.story({
  name: "(Test) Removed Lower Handle Releases Pending Resize",
  args: { rowHeight: "s", onCustomRowHeightChange: fn() },
  render: (args) => <RowHeightLifecycleStory {...args} />,
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    await assertLowerHalfHandleRemoval(
      canvasElement,
      false,
      async () => {
        await userEvent.click(
          canvas.getByRole("button", { name: "Replace following row" }),
        );
      },
      args.onCustomRowHeightChange,
    );
  },
});

export const RemovedLowerHandleRollsBackPreview = meta.story({
  name: "(Test) Removed Lower Handle Rolls Back Preview",
  args: { rowHeight: "s", onCustomRowHeightChange: fn() },
  render: (args) => <RowHeightLifecycleStory {...args} />,
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    await assertLowerHalfHandleRemoval(
      canvasElement,
      true,
      async () => {
        await userEvent.click(
          canvas.getByRole("button", { name: "Replace following row" }),
        );
      },
      args.onCustomRowHeightChange,
    );
  },
});

export const RemovedKeyboardHandleCancelsResize = meta.story({
  name: "(Test) Removed Keyboard Handle Cancels Resize",
  args: {
    rowHeight: "s",
    customRowHeightPx: 80,
    onCustomRowHeightChange: fn(),
  },
  render: (args) => <RowHeightLifecycleStory {...args} initialRowCount={1} />,
  play: async ({ args, canvas, canvasElement }) => {
    const handle = canvas.getByRole("slider", { name: "Row height" });
    const frames = resizeFrames(canvasElement, 0);
    handle.focus();
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    await settleResize();
    expectResizeHeight(canvasElement, 0, 96);
    expect(canvas.getByTestId("resize-probe-0")).toHaveTextContent("expanded");
    fireEvent.click(
      canvas.getByRole("button", { name: "Append following row" }),
    );
    await settleResize();
    expect(handle).not.toBeInTheDocument();
    resizeFrames(canvasElement, 0).forEach((frame, index) =>
      expect(frame).toBe(frames[index]),
    );
    expect(args.onCustomRowHeightChange).not.toHaveBeenCalled();
    expectResizeHeight(canvasElement, 0, 80);
    expect(canvas.getByTestId("resize-probe-0")).toHaveTextContent("compact");
    const replacement = canvas.getByRole("slider", { name: "Row height" });
    await pointAtResizeHandle(replacement, "pointerdown", 0, 2);
    await pointAtResizeHandle(replacement, "pointermove", 48, 2);
    await pointAtResizeHandle(replacement, "pointerup", 48, 2);
    expect(args.onCustomRowHeightChange).toHaveBeenCalledTimes(1);
    expect(args.onCustomRowHeightChange).toHaveBeenCalledWith(128);
  },
});

export const PinnedCellMatchesRowHighlight = meta.story({
  name: "(Test) Pinned Cell Matches Row Highlight",
  args: {
    tableName: "story-pinned-cell-row-highlight",
    columns: rightPinnedColumns,
    rowSelection: { [TRACE_ROWS[0]!.id]: true },
  },
  play: async ({ canvasElement }) => {
    const pinnedHeader = canvasElement.querySelector<HTMLTableCellElement>(
      "thead tr:last-child th:last-child",
    );
    const selectedRow = canvasElement.querySelector<HTMLTableRowElement>(
      'tbody tr[data-row-index="0"]',
    );
    const idleRow = canvasElement.querySelector<HTMLTableRowElement>(
      'tbody tr[data-row-index="1"]',
    );
    if (!pinnedHeader || !selectedRow || !idleRow) {
      throw new globalThis.Error("Expected table header and body rows");
    }

    const selectedPinnedCell = selectedRow.cells[selectedRow.cells.length - 1];
    const idlePinnedCell = idleRow.cells[idleRow.cells.length - 1];
    const surfaceBg = getComputedStyle(pinnedHeader).backgroundColor;
    const selectedRowBg = getComputedStyle(selectedRow).backgroundColor;

    expect(surfaceBg).not.toBe("rgba(0, 0, 0, 0)");
    expect(selectedRowBg).not.toBe(surfaceBg);
    expect(getComputedStyle(idlePinnedCell).position).toBe("sticky");
    expect(getComputedStyle(idlePinnedCell).backgroundColor).toBe(surfaceBg);
    expect(getComputedStyle(selectedPinnedCell).backgroundColor).toBe(
      selectedRowBg,
    );

    if ("__vitest_browser__" in globalThis) {
      const { userEvent: browserUserEvent } = await import("vitest/browser");
      await browserUserEvent.hover(idlePinnedCell);
      await waitFor(() => {
        const hoveredRowBg = getComputedStyle(idleRow).backgroundColor;
        expect(hoveredRowBg).toBe(selectedRowBg);
        expect(getComputedStyle(idlePinnedCell).backgroundColor).toBe(
          hoveredRowBg,
        );
      });
      await browserUserEvent.unhover(idlePinnedCell);
    }
  },
});

type ResizeStoryRow = {
  id: string;
  value: string;
  status: string;
  mode: number;
};

type ResizeProbeCellProps = { rowIndex: number };

type RowHeightLifecycleStoryProps = Pick<
  DataTableDemoProps,
  | "rowHeight"
  | "customRowHeights"
  | "customRowHeightPx"
  | "onCustomRowHeightChange"
> & { initialRowCount?: number };
