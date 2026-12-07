import Link from "next/link";
import { type RouterOutputs } from "@/src/utils/api";
import { type NotebookBlock } from "@/src/features/notebooks/schema";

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
    <div className="ph-no-capture bg-background flex min-w-0 flex-col overflow-hidden rounded-lg border text-sm">
      <header className="bg-muted/40 flex items-center justify-between gap-2 border-b px-4 py-2">
        <span className="font-bold capitalize">{target.kind}</span>
        <Link className="text-muted-foreground underline" href={path}>
          Open {target.kind}
        </Link>
      </header>
      <div className="max-h-[32rem] divide-y overflow-auto">
        {entries.map(
          ({ id, traceId, name, timestamp, input, output }, index) => (
            <details className="px-4 py-2" key={`${traceId}:${id}:${index}`}>
              <summary className="cursor-pointer wrap-break-word">
                {name ?? id}{" "}
                <time className="text-muted-foreground text-xs">
                  {new Date(timestamp).toISOString()}
                </time>
              </summary>
              {target.kind === "session" && traceId && (
                <Link
                  href={`${projectPath}/traces/${encodeURIComponent(traceId)}`}
                >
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
          ),
        )}
      </div>
    </div>
  );
}
