import { type ComponentProps } from "react";
import { NotebookChart } from "./components/NotebookChart/NotebookChart";
import { EvidenceEmbed } from "./components/EvidenceEmbed/EvidenceEmbed";
import { EvidenceTable } from "../EvidenceTable/EvidenceTable";

type TableState =
  | { type: "loading" | "unavailable" }
  | { type: "ready"; rows: ComponentProps<typeof EvidenceTable>["rows"] };

type EmbedState =
  | { type: "loading" | "unavailable" }
  | { type: "ready"; entries: ComponentProps<typeof EvidenceEmbed>["entries"] };

type Props =
  | ({ kind: "chart" } & Omit<ComponentProps<typeof NotebookChart>, "state"> & {
        state:
          | ComponentProps<typeof NotebookChart>["state"]
          | { type: "unavailable" };
      })
  | { kind: "table"; columns: string[]; state: TableState }
  | {
      kind: "embed";
      projectId: string;
      target: ComponentProps<typeof EvidenceEmbed>["target"];
      state: EmbedState;
    };

export function NotebookLiveBlock(props: Props) {
  switch (props.kind) {
    case "chart":
      if (props.state.type === "unavailable") return <p>Chart unavailable.</p>;
      return <NotebookChart block={props.block} state={props.state} />;
    case "table":
      if (props.state.type === "loading") return <p>Loading observations…</p>;
      if (props.state.type !== "ready") return <p>Observations unavailable.</p>;
      return <EvidenceTable columns={props.columns} rows={props.state.rows} />;
    case "embed": {
      const { projectId, target, state } = props;
      if (state.type === "loading") return <p>Loading {target.kind}…</p>;
      if (state.type !== "ready" || state.entries.length === 0) {
        return (
          <p>{target.kind === "trace" ? "Trace" : "Session"} unavailable.</p>
        );
      }
      return (
        <EvidenceEmbed
          projectId={projectId}
          target={target}
          entries={state.entries}
        />
      );
    }
  }
}
