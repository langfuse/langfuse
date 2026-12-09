import { useState } from "react";
import { EmptyState } from "@/src/components/illustrations/EmptyState/EmptyState";
import { Button } from "@/src/components/design-system/Button/Button";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard";

const SETUP_PROMPT =
  "Inspect this project's existing Langfuse tracing integration. Run one named agent that calls a tool or delegates to a second agent. Show me which identity field reaches the agent run, model calls and tools in Langfuse. If the name is missing, suggest the smallest change for this framework.";

export function AgentsEmptyState({
  emptyPeriod,
  changePeriod,
}: {
  emptyPeriod: boolean;
  changePeriod?: () => void;
}) {
  const { copy, isCopied } = useCopyToClipboard();
  const [copyFailed, setCopyFailed] = useState(false);
  return (
    <EmptyState size="lg">
      <EmptyState.Illustration
        drawing="traces"
        motion="subtle"
        backdrop="none"
        accent="highlight"
      />
      <EmptyState.Title level="h2">
        {emptyPeriod
          ? "No agent names found in this period"
          : "See your agents here"}
      </EmptyState.Title>
      <EmptyState.Description>
        {emptyPeriod
          ? "Try another period or trace a named agent run."
          : "Trace a named agent run to see its activity and open it in Tracing."}
      </EmptyState.Description>
      <EmptyState.Actions>
        {emptyPeriod && changePeriod ? (
          <Button text="Show last 30 days" onClick={changePeriod} />
        ) : (
          <Button
            text={isCopied ? "Copied" : "Copy setup prompt"}
            onClick={() => {
              setCopyFailed(false);
              copy(SETUP_PROMPT).catch(() => setCopyFailed(true));
            }}
          />
        )}
        <Button
          text="Tracing quickstart"
          variant="ghost"
          href="https://langfuse.com/docs/observability/get-started"
        />
      </EmptyState.Actions>
      {copyFailed && (
        <p
          role="status"
          className="text-muted-foreground mt-2 max-w-md text-sm"
        >
          Copy was unavailable. Select the setup prompt below to copy it.
        </p>
      )}
      <details className="mt-4 max-w-lg text-left text-sm">
        <summary className="text-muted-foreground cursor-pointer text-center">
          Setup prompt
        </summary>
        <p className="mt-2 rounded-md border p-3 select-all">{SETUP_PROMPT}</p>
        <p className="text-muted-foreground mt-2 text-xs">
          To include model calls and tools in an agent’s dashboard, record its
          name on those observations too.
        </p>
      </details>
    </EmptyState>
  );
}
