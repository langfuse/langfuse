import { type ComponentProps } from "react";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { type RouterInputs } from "@/src/utils/api";
import { assertUnreachable } from "@/src/utils/types";
import { type LiveReportBlock } from "../ReportDocument/components/ReportBlock/ReportBlock";
import { ReportLiveBlock } from "./ReportLiveBlock";
import { useReportLiveTable } from "./hooks/useReportLiveTable";
import { useReportChart } from "./hooks/useReportChart";
import { EvidenceEmbed } from "./components/EvidenceEmbed/EvidenceEmbed";

export type Snapshot = Pick<
  RouterInputs["reports"]["liveTable"],
  "projectId" | "reportId" | "documentId" | "revision" | "expectedRevision"
> & {
  readPath: ResolvedReadPath;
};

function ConnectedLiveTable({
  snapshot,
  block,
}: {
  snapshot: Snapshot;
  block: Extract<LiveReportBlock, { schema: "table@1" }>;
}) {
  const result = useReportLiveTable(snapshot, block.id);
  const state = ((): Extract<
    ComponentProps<typeof ReportLiveBlock>,
    { kind: "table" }
  >["state"] => {
    if (
      snapshot.readPath === "v3" ||
      result.isError ||
      !("source" in block.props)
    )
      return { type: "unavailable" };
    if (result.isPending) return { type: "loading" };
    return { type: "ready", rows: result.data };
  })();
  return (
    <ReportLiveBlock
      kind="table"
      columns={
        "source" in block.props
          ? block.props.columns.map(({ label }) => label)
          : []
      }
      state={state}
    />
  );
}

function ConnectedLiveChart({
  snapshot,
  block,
}: {
  snapshot: Snapshot;
  block: Extract<LiveReportBlock, { schema: "chart@1" }>;
}) {
  const result = useReportChart(snapshot, block.id);
  const state = ((): Extract<
    ComponentProps<typeof ReportLiveBlock>,
    { kind: "chart" }
  >["state"] => {
    if (snapshot.readPath === "v3") return { type: "unavailable" };
    if (result.isSuccess) return { type: "ready", rows: result.data };
    if (result.isError)
      return { type: "error", onRetry: () => result.refetch() };
    return { type: "loading" };
  })();
  return <ReportLiveBlock kind="chart" block={block} state={state} />;
}

export function ConnectedReportBlock({
  block,
  snapshot,
}: {
  block: LiveReportBlock;
  snapshot: Snapshot;
}) {
  if (block.schema === "chart@1")
    return <ConnectedLiveChart snapshot={snapshot} block={block} />;
  if (block.schema === "table@1")
    return <ConnectedLiveTable snapshot={snapshot} block={block} />;
  if (block.schema === "embed@1")
    return (
      <EvidenceEmbed
        projectId={snapshot.projectId}
        target={block.props.target}
      />
    );
  return assertUnreachable(block);
}
