import { useState } from "react";
import { SkillLinkedTraces } from "./SkillLinkedTraces";
import { Filter, RefreshCw } from "@langfuse/icons";
import {
  Table,
  type AsyncTableData,
} from "@/src/components/design-system/table/Table";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { createNumberTableColumn } from "@/src/components/design-system/table/columns/createNumberTableColumn";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { StatusMessage } from "@/src/components/design-system/StatusMessage/StatusMessage";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  useDefaultLayout,
} from "@/src/components/ui/resizable";
import { TableHeaderControls } from "@/src/components/table/TableHeaderControls";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { useTableDateRange } from "@/src/hooks/useTableDateRange";
import { rangeToString, type TimeRange } from "@/src/utils/date-range-utils";
import { useSkillAnalytics } from "@/src/features/skills/hooks/useSkillAnalytics";
type SkillAnalyticsProps = {
  projectId: string;
  skillId: string;
  name: string;
  version: number;
  paths: string[];
};
type FileUsage = {
  path: string;
  loads: number;
};

const PANEL_IDS = ["files", "observations"];

export function SkillAnalytics(props: SkillAnalyticsProps) {
  const { timeRange, setTimeRange } = useTableDateRange(props.projectId);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <TableHeaderControls timeRange={timeRange} setTimeRange={setTimeRange} />
      <SkillAnalyticsDashboard
        key={`${props.skillId}:${rangeToString(timeRange)}`}
        {...props}
        timeRange={timeRange}
      />
    </div>
  );
}

function SkillAnalyticsDashboard({
  projectId,
  skillId,
  name,
  version,
  paths,
  timeRange,
}: SkillAnalyticsProps & { timeRange: TimeRange }) {
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: "skill-usage-split",
    panelIds: PANEL_IDS,
    storage: "local",
  });
  const { available, loaded, files, handleRefresh } = useSkillAnalytics({
    projectId,
    skillId,
    timeRange,
  });
  const fileMetrics = new Map(
    (files.data ?? []).map((file) => [String(file.loadedFilePaths), file]),
  );
  const fileRows = paths
    .map((path): FileUsage => {
      const file = fileMetrics.get(path);
      return {
        path,
        loads: Number(file?.count_count ?? 0),
      };
    })
    .toSorted((a, b) => b.loads - a.loads || a.path.localeCompare(b.path));
  const error = available.error ?? loaded.error ?? files.error;
  const fileTableData = prepareFileTableData(
    files.isPending,
    files.error,
    fileRows,
  );
  return (
    <>
      <PageHeaderControlsPortal>
        <IconButton
          icon={RefreshCw}
          label="Refresh metrics"
          title="Refresh metrics"
          variant="outline"
          onClick={handleRefresh}
          disabled={
            available.isFetching || loaded.isFetching || files.isFetching
          }
        />
      </PageHeaderControlsPortal>
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
        {error ? (
          <StatusMessage
            level="ERROR"
            size="compact"
            message={`Could not load some metrics: ${error.message}. Use Refresh metrics to retry.`}
          />
        ) : null}
        <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <Metric
            label="Available"
            value={
              available.data
                ? Number(available.data[0]?.count_count ?? 0)
                : null
            }
            loading={available.isPending}
            description="Observations offering this skill version"
          />
          <Metric
            label="Loaded"
            value={
              loaded.data ? Number(loaded.data[0]?.count_count ?? 0) : null
            }
            loading={loaded.isPending}
            description="Observations loading one or more files"
          />
        </div>
        {/* min-h-96 fits both panels' minimum sizes; shorter screens scroll the tab instead. */}
        <ResizablePanelGroup
          orientation="vertical"
          defaultLayout={defaultLayout}
          onLayoutChanged={onLayoutChanged}
          className="min-h-96 flex-1"
        >
          <ResizablePanel
            id="files"
            defaultSize="14rem"
            minSize="7rem"
            className="flex flex-col"
          >
            <section className="flex min-h-0 flex-1 flex-col gap-2 rounded-lg border pt-2">
              <div className="shrink-0 px-3">
                <h3 className="text-sm font-bold">File usage</h3>
              </div>
              <div className="ph-no-capture flex min-h-0 flex-1 flex-col overflow-hidden [&_tbody>tr]:h-8 [&_tbody>tr>td:not([colspan])]:py-1 [&_tbody>tr>td:not([colspan])>div]:h-6">
                <Table<FileUsage>
                  tableName="Skill file usage"
                  columns={[
                    createTextTableColumn<FileUsage>({
                      accessorKey: "path",
                      header: "File",
                      size: 320,
                      trailingAction: {
                        type: "custom",
                        icon: Filter,
                        label: "Filter observations by this file",
                        onClick: ({ row }) =>
                          setSelectedFile(row.original.path),
                      },
                    }),
                    createNumberTableColumn<FileUsage>({
                      accessorKey: "loads",
                      header: "Loads",
                      size: 110,
                      formatter: formatCount,
                    }),
                  ]}
                  data={fileTableData}
                  onRowClick={(file) => setSelectedFile(file.path)}
                  loadingRowCount={Math.min(paths.length, 10)}
                />
              </div>
            </section>
          </ResizablePanel>
          <ResizableHandle
            variant="gap"
            withHandle="hover"
            className="my-1.5"
            aria-label="Resize file usage and observations"
          />
          <ResizablePanel
            id="observations"
            minSize="15rem"
            className="flex flex-col"
          >
            <SkillLinkedTraces
              projectId={projectId}
              name={name}
              version={version}
              timeRange={timeRange}
              fileFilter={
                selectedFile !== null
                  ? {
                      skillId,
                      path: selectedFile,
                      onClear: () => setSelectedFile(null),
                    }
                  : undefined
              }
            />
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </>
  );
}

function Metric({
  label,
  value,
  description,
  loading,
}: {
  label: string;
  value: number | null;
  description: string;
  loading: boolean;
}) {
  const displayValue = value === null ? "—" : formatCount(value);
  return (
    <div className="flex flex-col gap-1 rounded-lg border px-3 py-2">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm">{label}</p>
        {loading ? (
          <div className="bg-skeleton h-6 w-12 rounded-md" />
        ) : (
          <p className="text-lg font-bold tabular-nums">{displayValue}</p>
        )}
      </div>
      <p className="text-muted-foreground text-xs">{description}</p>
    </div>
  );
}

function prepareFileTableData(
  loading: boolean,
  error: { message: string } | null,
  rows: FileUsage[],
): AsyncTableData<FileUsage[]> {
  if (loading) return { status: "loading" };
  if (error) return { status: "error", error: error.message };
  return { status: "success", data: rows };
}

function formatCount(value: number) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 0 });
}
