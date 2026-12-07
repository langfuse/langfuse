import { type ComponentProps } from "react";
import { NotebookChart } from "./components/NotebookChart/NotebookChart";
import { EvidenceTable } from "../EvidenceTable/EvidenceTable";

type TableState =
  | { type: "loading" | "unavailable" }
  | { type: "ready"; rows: ComponentProps<typeof EvidenceTable>["rows"] };

type NotebookLiveBlockProps =
  | ({ kind: "chart" } & Omit<ComponentProps<typeof NotebookChart>, "state"> & {
        state:
          | ComponentProps<typeof NotebookChart>["state"]
          | { type: "unavailable" };
      })
  | { kind: "table"; columns: string[]; state: TableState };

export function NotebookLiveBlock(props: NotebookLiveBlockProps) {
  switch (props.kind) {
    case "chart":
      if (props.state.type === "unavailable") return <p>Chart unavailable.</p>;
      return <NotebookChart block={props.block} state={props.state} />;
    case "table":
      if (props.state.type === "loading") return <p>Loading observations…</p>;
      if (props.state.type !== "ready") return <p>Observations unavailable.</p>;
      return <EvidenceTable columns={props.columns} rows={props.state.rows} />;
  }
}
