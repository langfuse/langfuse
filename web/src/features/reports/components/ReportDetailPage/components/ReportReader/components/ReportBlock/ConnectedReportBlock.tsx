import { ReportBlock } from "./ReportBlock";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { type RouterInputs } from "@/src/utils/api";
import { assertUnreachable } from "@/src/utils/types";
import { type DelegatedReportBlock } from "../ReportDocument/ReportDocument";
import { useReportLiveTable } from "./hooks/useReportLiveTable";
import { useReportChart } from "./hooks/useReportChart";

export type Snapshot = Pick<
  RouterInputs["reports"]["liveTable"],
  "projectId" | "reportId" | "documentId" | "revision" | "expectedRevision"
> & {
  readPath: ResolvedReadPath;
};

function ConnectedReportLiveTable({
  snapshot,
  block,
}: {
  snapshot: Snapshot;
  block: Extract<DelegatedReportBlock, { schema: "table@1" }>;
}) {
  const result = useReportLiveTable(snapshot, block.id);
  if (
    snapshot.readPath === "v3" ||
    result.isError ||
    !("source" in block.props)
  ) {
    return <ReportBlock kind="table" state={{ type: "unavailable" }} />;
  }
  if (result.isPending)
    return <ReportBlock kind="table" state={{ type: "loading" }} />;
  return (
    <ReportBlock
      kind="table"
      state={{
        type: "ready",
        columns: block.props.columns.map(({ label }) => label),
        rows: result.data,
      }}
    />
  );
}

function ConnectedReportLiveChart({
  snapshot,
  block,
}: {
  snapshot: Snapshot;
  block: Extract<DelegatedReportBlock, { schema: "chart@1" }>;
}) {
  const result = useReportChart(snapshot, block.id);
  if (snapshot.readPath === "v3") {
    return (
      <ReportBlock kind="chart" block={block} state={{ type: "unavailable" }} />
    );
  }
  if (result.isSuccess) {
    return (
      <ReportBlock
        kind="chart"
        block={block}
        state={{ type: "ready", rows: result.data }}
      />
    );
  }
  if (result.isError) {
    return (
      <ReportBlock
        kind="chart"
        block={block}
        state={{ type: "error", onRetry: () => result.refetch() }}
      />
    );
  }
  return <ReportBlock kind="chart" block={block} state={{ type: "loading" }} />;
}

export function ConnectedReportBlock({
  block,
  snapshot,
}: {
  block: DelegatedReportBlock;
  snapshot: Snapshot;
}) {
  if (block.schema === "chart@1")
    return <ConnectedReportLiveChart snapshot={snapshot} block={block} />;
  if (block.schema === "table@1") {
    return "source" in block.props ? (
      <ConnectedReportLiveTable snapshot={snapshot} block={block} />
    ) : (
      <ReportBlock kind="table" state={{ ...block.props, type: "ready" }} />
    );
  }
  return assertUnreachable(block);
}
