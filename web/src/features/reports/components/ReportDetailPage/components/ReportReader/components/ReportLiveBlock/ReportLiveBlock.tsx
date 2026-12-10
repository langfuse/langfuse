import { type ComponentProps } from "react";
import { ReportChart } from "./components/ReportChart/ReportChart";
import { EvidenceTable } from "../EvidenceTable/EvidenceTable";

type TableState =
  | { type: "loading" | "unavailable" }
  | { type: "ready"; rows: ComponentProps<typeof EvidenceTable>["rows"] };

type ReportLiveBlockProps =
  | ({ kind: "chart" } & Omit<ComponentProps<typeof ReportChart>, "state"> & {
        state:
          | ComponentProps<typeof ReportChart>["state"]
          | { type: "unavailable" };
      })
  | { kind: "table"; columns: string[]; state: TableState };

export function ReportLiveBlock(props: ReportLiveBlockProps) {
  switch (props.kind) {
    case "chart":
      if (props.state.type === "unavailable") return <p>Chart unavailable.</p>;
      return <ReportChart block={props.block} state={props.state} />;
    case "table":
      if (props.state.type === "loading") return <p>Loading observations…</p>;
      if (props.state.type !== "ready") return <p>Observations unavailable.</p>;
      return <EvidenceTable columns={props.columns} rows={props.state.rows} />;
  }
}
