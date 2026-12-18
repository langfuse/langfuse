import { useState } from "react";
import { Check, Copy } from "@langfuse/icons";
import { EmptyState } from "@/src/components/illustrations/EmptyState/EmptyState";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { CodeSection } from "@/src/components/design-system/CodeSection/CodeSection";
import { OpenInAgentButton } from "@/src/components/design-system/OpenInAgentButton/OpenInAgentButton";
import { useOpenInAgent } from "@/src/features/open-in-agent/hooks/useOpenInAgent";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { AgentExample } from "./AgentExample";

const SETUP_PROMPT =
  "Inspect this project’s Langfuse integration and instrument one existing agent without changing its behavior. Reuse the framework’s native tracing. Record one start per invocation with a stable agent name. For OpenTelemetry, set gen_ai.agent.name and gen_ai.operation.name=invoke_agent together on the agent span. Propagate only the active agent name to its model calls and tools. Keep them nested under that run. Preserve any real delegation without adding agents or duplicate spans. Run a synthetic example locally and verify one recorded run, its timing, and any model usage and tool calls in Langfuse. Report anything you could not verify.";

const SETUP_PROMPT_ID = "agents-setup";

const DOCS_HREF =
  "https://langfuse.com/docs/observability/features/metadata#propagated-metadata";

/**
 * A filled agent page, shown under the empty state: set on a panel and faded
 * out, so it reads as a sample. With `flush` the panel sits on the bottom edge
 * of a container that has no bottom padding.
 */
function ExampleAgent({ flush }: { flush: boolean }) {
  return (
    <div className={"mx-auto w-full max-w-6xl " + (flush ? "mt-auto" : "pb-6")}>
      <div
        className={
          "bg-muted flex flex-col gap-3 " +
          (flush ? "rounded-t-xl px-4 pt-4" : "rounded-xl p-4")
        }
      >
        <Badge text="EXAMPLE" color="filled" />
        <div className="relative">
          <div className="max-h-192 overflow-hidden rounded-lg border">
            <AgentExample />
          </div>
          <div
            aria-hidden
            className="from-muted pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-linear-to-t to-transparent"
          />
        </div>
      </div>
    </div>
  );
}

export function AgentsEmptyState({
  emptyPeriod,
  changePeriod,
  flush = false,
}: {
  emptyPeriod: boolean;
  changePeriod?: () => void;
  flush?: boolean;
}) {
  const { copy, isCopied } = useCopyToClipboard();
  const [copyFailed, setCopyFailed] = useState(false);
  const projectId = useProjectIdFromURL();
  const { rememberedTool, openInTool } = useOpenInAgent(
    projectId ?? "",
    SETUP_PROMPT_ID,
  );
  // Without the copy button, the prompt box carries its own copy control.
  const showPeriodButton = emptyPeriod && changePeriod !== undefined;
  return (
    <>
      <EmptyState size={emptyPeriod ? "lg" : "xl"}>
        <EmptyState.Title level="h2">
          {emptyPeriod
            ? "No agent names found in this period"
            : "Trace your first agent"}
        </EmptyState.Title>
        <EmptyState.Description>
          {emptyPeriod
            ? "Try another period or record an agent name in your traces."
            : "Start tracing your agents to spot patterns and failures."}
        </EmptyState.Description>
        <div className="mt-3 w-full max-w-2xl text-left">
          <CodeSection content={SETUP_PROMPT} isCopyable={showPeriodButton}>
            <span className="relative -mb-3 block">
              <span className="text-muted-foreground block max-h-20 overflow-y-auto pb-6">
                {SETUP_PROMPT}
              </span>
              <span
                aria-hidden
                className="from-surface-section pointer-events-none absolute inset-x-0 bottom-0 block h-6 bg-linear-to-t to-transparent"
              />
            </span>
          </CodeSection>
        </div>
        <EmptyState.Actions>
          {showPeriodButton ? (
            <>
              <Button text="Docs" variant="outline" href={DOCS_HREF} />
              <Button text="Show last 30 days" onClick={changePeriod} />
            </>
          ) : (
            <>
              <OpenInAgentButton
                prompt={SETUP_PROMPT}
                rememberedTool={rememberedTool}
                onOpenIn={openInTool}
                variant="primary"
              />
              <Button
                text={isCopied ? "Copied" : "Copy prompt"}
                icon={isCopied ? Check : Copy}
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCopyFailed(false);
                  copy(SETUP_PROMPT).catch(() => setCopyFailed(true));
                }}
              />
              <Button text="Docs" variant="ghost" size="sm" href={DOCS_HREF} />
            </>
          )}
        </EmptyState.Actions>
        {copyFailed && (
          <p
            role="status"
            className="text-muted-foreground mt-2 max-w-md text-sm"
          >
            Copy was unavailable. Select the setup prompt above to copy it.
          </p>
        )}
      </EmptyState>
      <ExampleAgent flush={flush} />
    </>
  );
}
