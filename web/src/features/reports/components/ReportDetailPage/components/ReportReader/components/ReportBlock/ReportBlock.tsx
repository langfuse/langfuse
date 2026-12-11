import { type ComponentProps, type ReactNode } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { EvidenceTable } from "./components/EvidenceTable/EvidenceTable";
import { ReportChart } from "./components/ReportChart/ReportChart";

type ChartProps = ComponentProps<typeof ReportChart>;
type TableState =
  | { type: "loading" }
  | { type: "unavailable" }
  | ({ type: "ready" } & ComponentProps<typeof EvidenceTable>);

type ReportBlockProps =
  | { kind: "button"; label: string }
  | {
      kind: "chart";
      block: ChartProps["block"];
      state: ChartProps["state"] | { type: "unavailable" };
    }
  | { kind: "table"; state: TableState }
  | { kind: "embed"; content: ReactNode };

export function ReportBlock(props: ReportBlockProps) {
  switch (props.kind) {
    case "button":
      return (
        <Button type="button" variant="outline" disabled text={props.label} />
      );
    case "chart":
      if (props.state.type === "unavailable") return <p>Chart unavailable.</p>;
      return <ReportChart block={props.block} state={props.state} />;
    case "table":
      if (props.state.type === "loading") return <p>Loading observations…</p>;
      if (props.state.type === "unavailable")
        return <p>Observations unavailable.</p>;
      return (
        <EvidenceTable columns={props.state.columns} rows={props.state.rows} />
      );
    case "embed":
      return props.content;
  }
}
