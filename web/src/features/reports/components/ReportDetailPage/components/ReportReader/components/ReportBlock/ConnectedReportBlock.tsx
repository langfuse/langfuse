import { ReportBlock } from "./ReportBlock";
import { type ComponentProps } from "react";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { type RouterInputs } from "@/src/utils/api";
import { assertUnreachable } from "@/src/utils/types";
import { type DelegatedReportBlock } from "../ReportDocument/ReportDocument";
import { useReportLiveTable } from "./hooks/useReportLiveTable";
import { useReportChart } from "./hooks/useReportChart";
import { EvidenceEmbed } from "./components/EvidenceEmbed/EvidenceEmbed";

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
  const state: Extract<
    ComponentProps<typeof ReportBlock>,
    { kind: "chart" }
  >["state"] =
    snapshot.readPath === "v3"
      ? { type: "unavailable" }
      : result.isSuccess
        ? { type: "ready", rows: result.data }
        : result.isError
          ? { type: "error", onRetry: () => result.refetch() }
          : { type: "loading" };
  return <ReportBlock kind="chart" block={block} state={state} />;
}

export function ConnectedReportBlock({
  block,
  snapshot,
}: {
  block: DelegatedReportBlock;
  snapshot: Snapshot;
}) {
  if (block.schema === "button@1")
    return <ReportBlock kind="button" label={block.props.label} />;
  if (block.schema === "chart@1")
    return <ConnectedReportLiveChart snapshot={snapshot} block={block} />;
  if (block.schema === "table@1") {
    return "source" in block.props ? (
      <ConnectedReportLiveTable snapshot={snapshot} block={block} />
    ) : (
      <ReportBlock kind="table" state={{ ...block.props, type: "ready" }} />
    );
  }
  if (block.schema === "embed@1")
    return (
      <ReportBlock
        kind="embed"
        content={
          <EvidenceEmbed
            projectId={snapshot.projectId}
            target={block.props.target}
          />
        }
      />
    );
  return assertUnreachable(block);
}
