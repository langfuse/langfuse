"use client";

import {
  collectInAppAgentBatchRefs,
  InAppAgentBatchArgsSchema,
  InAppAgentBatchResultSchema,
  toBareToolName,
  type InAppAgentBatchArgs,
  type InAppAgentBatchResult,
  type InAppAgentBatchStepResult,
} from "@langfuse/shared/in-app-agent";
import { type ComponentProps } from "react";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { InAppAgentToolPayload } from "./InAppAgentToolPayload";
import { InAppAgentToolResultPayload } from "./InAppAgentToolResultPayload";
import type { InAppAgentToolCallContent } from "./utils/utils";

const STEP_STATUS_BADGE: Record<
  InAppAgentBatchStepResult["status"],
  Pick<ComponentProps<typeof Badge>, "text" | "color">
> = {
  ok: { text: "Done", color: "success" },
  error: { text: "Failed", color: "error" },
  skipped: { text: "Skipped", color: "filled" },
  timeout: { text: "Timed out", color: "warning" },
};

export function parseInAppAgentBatchArgs(
  value: string,
): InAppAgentBatchArgs | undefined {
  return parseJson(value, InAppAgentBatchArgsSchema);
}

export function InAppAgentBatchToolCallDetails({
  tool,
  args,
}: {
  tool: InAppAgentToolCallContent;
  args: InAppAgentBatchArgs;
}) {
  const result =
    tool.result !== undefined
      ? parseJson(tool.result, InAppAgentBatchResultSchema)
      : undefined;
  const stepResults = new Map(result?.steps.map((step) => [step.id, step]));

  // Step ids, errors and previews can carry project data: keep them out of
  // session replay.
  return (
    <div className="ph-no-capture flex flex-col gap-2">
      <ol className="border-border bg-muted divide-border divide-y overflow-hidden rounded-md border text-xs">
        {args.steps.map((step, index) => (
          <BatchStepRow
            key={step.id}
            index={index}
            id={step.id}
            toolName={toBareToolName(step.tool)}
            args={step.args}
            maxPages={step.paginate?.maxPages}
            result={stepResults.get(step.id)}
          />
        ))}
      </ol>
      {result ? <BatchSummary result={result} /> : null}
      {tool.error !== undefined && (
        <InAppAgentToolResultPayload status={tool.status} value={tool.error} />
      )}
    </div>
  );
}

function BatchStepRow({
  index,
  id,
  toolName,
  args,
  maxPages,
  result,
}: {
  index: number;
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  maxPages: number | undefined;
  result: InAppAgentBatchStepResult | undefined;
}) {
  const refs = collectInAppAgentBatchRefs(args);
  const details = [
    maxPages !== undefined ? `up to ${maxPages} pages` : null,
    refs.length > 0
      ? `uses ${[...new Set(refs.map((ref) => ref.split(".")[0]))].join(", ")}`
      : null,
  ].filter(Boolean);

  return (
    <li>
      <details className="group/step">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-2.5 py-1.5 [&::-webkit-details-marker]:hidden">
          <span className="text-muted-foreground w-4 shrink-0 text-right tabular-nums">
            {index + 1}
          </span>
          <span
            className="min-w-0 flex-1 truncate"
            title={[toolName, id, ...details].join(" · ")}
          >
            <span className="font-bold">{toolName}</span>
            <span className="text-muted-foreground"> · {id}</span>
            {details.length > 0 ? (
              <span className="text-muted-foreground">
                {" "}
                · {details.join(" · ")}
              </span>
            ) : null}
          </span>
          {result ? <StepOutcome result={result} /> : null}
        </summary>
        <div className="flex flex-col gap-2 px-2.5 pb-2">
          <InAppAgentToolPayload
            toolName={toolName}
            kind="arguments"
            label="Arguments"
            value={JSON.stringify(args)}
            variant="default"
          />
          {result?.error ? (
            <p className="text-destructive wrap-break-word">{result.error}</p>
          ) : null}
          {result?.file ? (
            <p className="text-muted-foreground">
              Saved to <code className="font-mono">{result.file}</code>
            </p>
          ) : null}
          {result?.preview && !result.file ? (
            <InAppAgentToolPayload
              toolName={toolName}
              kind="result"
              label="Result"
              value={result.preview}
              variant="default"
            />
          ) : null}
        </div>
      </details>
    </li>
  );
}

function StepOutcome({ result }: { result: InAppAgentBatchStepResult }) {
  const facts = [
    result.pages !== undefined
      ? `${result.pages} ${result.pages === 1 ? "page" : "pages"}`
      : null,
    result.items !== undefined ? `${result.items} items` : null,
    result.ms !== undefined ? formatMs(result.ms) : null,
  ].filter(Boolean);

  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {facts.length > 0 ? (
        <span className="text-muted-foreground tabular-nums">
          {facts.join(" · ")}
        </span>
      ) : null}
      <Badge size="sm" {...STEP_STATUS_BADGE[result.status]} />
    </span>
  );
}

function BatchSummary({ result }: { result: InAppAgentBatchResult }) {
  const done = result.steps.filter((step) => step.status === "ok").length;

  return (
    <p className="text-muted-foreground text-xs">
      {done} of {result.steps.length} steps done in {formatMs(result.elapsedMs)}
      {result.note ? `. ${result.note}` : null}
    </p>
  );
}

function formatMs(ms: number) {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function parseJson<T>(
  value: string,
  schema: { safeParse: (input: unknown) => { data?: T } },
): T | undefined {
  try {
    return schema.safeParse(JSON.parse(value) as unknown).data;
  } catch {
    return undefined;
  }
}
