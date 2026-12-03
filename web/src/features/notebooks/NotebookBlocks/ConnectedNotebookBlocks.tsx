import { type ComponentProps } from "react";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { api, type RouterInputs } from "@/src/utils/api";
import { assertUnreachable } from "@/src/utils/types";
import { NotebookBlocks, type LiveNotebookBlock } from "./NotebookBlocks";
import { NotebookChart } from "../NotebookChart";
import { EvidenceEmbed } from "./components/EvidenceEmbed/EvidenceEmbed";
import { EvidenceTable } from "./components/EvidenceTable/EvidenceTable";

type Snapshot = Pick<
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
  const result = api.notebooks.liveTable.useQuery(
    { ...snapshot, blockId: block.id },
    { enabled: snapshot.readPath === "v4", meta: { silentAllErrors: true } },
  );
  if (snapshot.readPath === "v3") return <p>Observations unavailable.</p>;
  if (result.isPending) return <p>Loading observations…</p>;
  if (result.isError || !("source" in block.props))
    return <p>Observations unavailable.</p>;
  return (
    <EvidenceTable
      columns={block.props.columns.map(({ label }) => label)}
      rows={result.data}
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
  const result = api.notebooks.chart.useQuery(
    { ...snapshot, blockId: block.id },
    { enabled: snapshot.readPath === "v4", meta: { silentAllErrors: true } },
  );
  if (snapshot.readPath === "v3") return <p>Chart unavailable.</p>;
  const state = ((): ComponentProps<typeof NotebookChart>["state"] => {
    if (result.isSuccess) return { type: "ready", rows: result.data };
    if (result.isError)
      return { type: "error", onRetry: () => result.refetch() };
    return { type: "loading" };
  })();
  return <NotebookChart block={block} state={state} />;
}

function ConnectedEvidenceEmbed({
  snapshot,
  block,
}: {
  snapshot: Snapshot;
  block: Extract<LiveNotebookBlock, { schema: "embed@1" }>;
}) {
  const { target } = block.props;
  const result = api.notebooks.embed.useQuery(
    { ...snapshot, blockId: block.id },
    { meta: { silentAllErrors: true } },
  );
  if (result.isPending) return <p>Loading {target.kind}…</p>;
  if (result.isError || result.data.length === 0)
    return <p>{target.kind === "trace" ? "Trace" : "Session"} unavailable.</p>;
  return (
    <EvidenceEmbed
      projectId={snapshot.projectId}
      target={target}
      entries={result.data}
    />
  );
}

export function ConnectedNotebookBlocks({
  jsonl,
  snapshot,
}: {
  jsonl: string;
  snapshot: Snapshot;
}) {
  return (
    <NotebookBlocks
      jsonl={jsonl}
      renderLiveBlock={(block) => {
        if (block.schema === "chart@1")
          return <ConnectedLiveChart snapshot={snapshot} block={block} />;
        if (block.schema === "table@1")
          return <ConnectedLiveTable snapshot={snapshot} block={block} />;
        if (block.schema === "embed@1")
          return <ConnectedEvidenceEmbed snapshot={snapshot} block={block} />;
        return assertUnreachable(block);
      }}
    />
  );
}
