import { type ComponentProps, type ReactNode } from "react";
import { EvidenceTable } from "./components/EvidenceTable/EvidenceTable";
import { ReportChart } from "./components/ReportChart/ReportChart";

type ChartProps = ComponentProps<typeof ReportChart>;
type ReportBlockProps =
  | ({ kind: "chart" } & ChartProps)
  | ({ kind: "table" } & ComponentProps<typeof EvidenceTable>)
  | { kind: "embed"; content: ReactNode };

export function ReportBlock(props: ReportBlockProps) {
  switch (props.kind) {
    case "chart":
      return <ReportChart block={props.block} state={props.state} />;
    case "table":
      return <EvidenceTable state={props.state} />;
    case "embed":
      return props.content;
  }
}
