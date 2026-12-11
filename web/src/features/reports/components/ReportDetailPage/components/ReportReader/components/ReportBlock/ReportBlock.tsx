import { type ComponentProps } from "react";
import { EvidenceTable } from "./components/EvidenceTable/EvidenceTable";
import { ReportChart } from "./components/ReportChart/ReportChart";

type ChartProps = ComponentProps<typeof ReportChart>;
type ReportBlockProps =
  | ({ kind: "chart" } & ChartProps)
  | ({ kind: "table" } & ComponentProps<typeof EvidenceTable>);

export function ReportBlock(props: ReportBlockProps) {
  switch (props.kind) {
    case "chart":
      return <ReportChart block={props.block} state={props.state} />;
    case "table":
      return <EvidenceTable state={props.state} />;
  }
}
