import { type ComponentProps } from "react";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { type RouterInputs } from "@/src/utils/api";
import { assertUnreachable } from "@/src/utils/types";
import { type LiveNotebookBlock } from "../NotebookDetailPage/components/NotebookReader/components/NotebookDocument/components/NotebookBlock/NotebookBlock";
import { NotebookLiveBlock } from "./NotebookLiveBlock";
import { useNotebookLiveTable } from "../../hooks/useNotebookLiveTable";
import { useNotebookChart } from "../../hooks/useNotebookChart";
import { useNotebookEmbed } from "../../hooks/useNotebookEmbed";

export type Snapshot = Pick<
  RouterInputs["notebooks"]["embed"],
  "projectId" | "notebookId" | "documentId" | "revision" | "expectedRevision"
> & {
  readPath: ResolvedReadPath;
};

function ConnectedLiveTable({
  snapshot,
  block,
}: {
  snapshot: Snapshot;
  block: Extract<LiveNotebookBlock, { schema: "table@1" }>;
}) {
  const result = useNotebookLiveTable(snapshot, block.id);
  const state = ((): Extract<
    ComponentProps<typeof NotebookLiveBlock>,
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
    <NotebookLiveBlock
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
  block: Extract<LiveNotebookBlock, { schema: "chart@1" }>;
}) {
  const result = useNotebookChart(snapshot, block.id);
  const state = ((): Extract<
    ComponentProps<typeof NotebookLiveBlock>,
    { kind: "chart" }
  >["state"] => {
    if (snapshot.readPath === "v3") return { type: "unavailable" };
    if (result.isSuccess) return { type: "ready", rows: result.data };
    if (result.isError)
      return { type: "error", onRetry: () => result.refetch() };
    return { type: "loading" };
  })();
  return <NotebookLiveBlock kind="chart" block={block} state={state} />;
}

function ConnectedEvidenceEmbed({
  snapshot,
  block,
}: {
  snapshot: Snapshot;
  block: Extract<LiveNotebookBlock, { schema: "embed@1" }>;
}) {
  const { target } = block.props;
  const result = useNotebookEmbed(snapshot, block.id);
  const state = ((): Extract<
    ComponentProps<typeof NotebookLiveBlock>,
    { kind: "embed" }
  >["state"] => {
    if (result.isPending) return { type: "loading" };
    if (result.isError) return { type: "unavailable" };
    return { type: "ready", entries: result.data };
  })();
  return (
    <NotebookLiveBlock
      kind="embed"
      projectId={snapshot.projectId}
      target={target}
      state={state}
    />
  );
}

export function ConnectedNotebookBlock({
  block,
  snapshot,
}: {
  block: LiveNotebookBlock;
  snapshot: Snapshot;
}) {
  if (block.schema === "chart@1")
    return <ConnectedLiveChart snapshot={snapshot} block={block} />;
  if (block.schema === "table@1")
    return <ConnectedLiveTable snapshot={snapshot} block={block} />;
  if (block.schema === "embed@1")
    return <ConnectedEvidenceEmbed snapshot={snapshot} block={block} />;
  return assertUnreachable(block);
}
