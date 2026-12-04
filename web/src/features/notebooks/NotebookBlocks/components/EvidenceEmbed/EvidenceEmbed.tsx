import Link from "next/link";
import { type RouterOutputs } from "@/src/utils/api";
import { type NotebookBlock } from "../../../schema";

export function EvidenceEmbed({
  projectId,
  target,
  entries,
}: {
  projectId: string;
  target: Extract<NotebookBlock, { schema: "embed@1" }>["props"]["target"];
  entries: RouterOutputs["notebooks"]["embed"];
}) {
  const projectPath = `/project/${encodeURIComponent(projectId)}`;
  const path = `${projectPath}/${target.kind === "trace" ? "traces" : "sessions"}/${encodeURIComponent(target.id)}`;
  return (
    <div className="max-h-[32rem] space-y-2 overflow-auto rounded border p-3">
      <Link href={path}>Open {target.kind}</Link>
      {entries.map(({ id, traceId, name, timestamp, input, output }, index) => (
        <details
          className="rounded border p-2"
          key={`${traceId}:${id}:${index}`}
        >
          <summary>
            {name ?? id} <time>{new Date(timestamp).toISOString()}</time>
          </summary>
          {target.kind === "session" && traceId && (
            <Link href={`${projectPath}/traces/${encodeURIComponent(traceId)}`}>
              Open trace
            </Link>
          )}
          {(
            [
              ["Input", input],
              ["Output", output],
            ] as const
          ).map(
            ([label, value]) =>
              value != null && (
                <div key={label}>
                  <h3>{label}</h3>
                  <pre className="overflow-auto whitespace-pre-wrap">
                    {typeof value === "string"
                      ? value
                      : JSON.stringify(value, null, 2)}
                  </pre>
                </div>
              ),
          )}
        </details>
      ))}
    </div>
  );
}
