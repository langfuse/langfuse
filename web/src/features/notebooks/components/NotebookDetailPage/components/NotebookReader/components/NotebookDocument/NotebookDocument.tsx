import { decodeNotebookBlockLine } from "../../../../../../fns/decodeNotebookBlockLine";
import {
  NotebookBlock,
  type RenderLiveBlock,
} from "./components/NotebookBlock/NotebookBlock";

export function NotebookDocument({
  jsonl,
  renderLiveBlock,
}: {
  jsonl: string;
  renderLiveBlock: RenderLiveBlock;
}) {
  return (
    <div className="ph-no-capture flex min-w-0 flex-1 flex-col gap-6">
      {jsonl.split("\n").map((line, index) => {
        const decoded = decodeNotebookBlockLine(line);
        if (decoded.kind === "empty") return null;
        if (decoded.kind === "invalid") {
          return <p key={index}>Unsupported block.</p>;
        }
        return (
          <NotebookBlock
            key={index}
            value={decoded.value}
            renderLiveBlock={renderLiveBlock}
          />
        );
      })}
    </div>
  );
}
