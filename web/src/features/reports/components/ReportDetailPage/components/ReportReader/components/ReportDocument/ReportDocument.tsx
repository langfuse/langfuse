import { decodeReportBlockLine } from "../../../../../../fns/decodeReportBlockLine";
import {
  ReportBlock,
  type RenderLiveBlock,
} from "./components/ReportBlock/ReportBlock";

export function ReportDocument({
  jsonl,
  renderLiveBlock,
}: {
  jsonl: string;
  renderLiveBlock: RenderLiveBlock;
}) {
  return (
    <div className="ph-no-capture flex min-w-0 flex-1 flex-col gap-6">
      {jsonl.split("\n").map((line, index) => {
        const decoded = decodeReportBlockLine(line);
        if (decoded.kind === "empty") return null;
        if (decoded.kind === "invalid") {
          return <p key={index}>Unsupported block.</p>;
        }
        return (
          <ReportBlock
            key={index}
            value={decoded.value}
            renderLiveBlock={renderLiveBlock}
          />
        );
      })}
    </div>
  );
}
