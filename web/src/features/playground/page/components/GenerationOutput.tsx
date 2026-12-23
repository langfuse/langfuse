import { useEffect, useRef, useState } from "react";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button as DesignSystemButton } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Button } from "@/src/components/ui/button";
import { usePlaygroundContext } from "../context/PlaygroundProvider";
import { ChatMessageRole, ChatMessageType } from "@langfuse/shared";
import { BracesIcon, Check, Copy, Plus, RotateCw } from "@langfuse/icons";
import { ToolCallCard } from "@/src/components/ChatMessages/ToolCallCard";
import { copyTextToClipboard } from "@/src/utils/clipboard";
import { ThinkingBlock } from "@/src/features/traces/components/ThinkingBlock";
import { captureUnknownError } from "@/src/utils/captureUnknownError";

export const GenerationOutput = () => {
  const [isCopied, setIsCopied] = useState(false);
  const [isAdded, setIsAdded] = useState(false);
  const [isJson, setIsJson] = useState(false);
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const {
    output,
    outputReasoning,
    outputJson,
    outputError,
    addMessage,
    outputToolCalls,
    scrollToMessage,
    handleSubmit,
    isStreaming,
    hasContent,
  } = usePlaygroundContext();

  const handleRetry = () => {
    handleSubmit().catch((err) => captureUnknownError("playground.run", err));
  };

  const handleCopy = () => {
    setIsCopied(true);
    const textToCopy = isJson ? outputJson : output;
    copyTextToClipboard(textToCopy);
    setTimeout(() => setIsCopied(false), 1000);
  };

  const handleAddAssistantMessage = () => {
    setIsAdded(true);
    const newMessage =
      outputToolCalls.length > 0
        ? addMessage({
            type: ChatMessageType.AssistantToolCall,
            role: ChatMessageRole.Assistant,
            content: output,
            toolCalls: outputToolCalls,
          })
        : addMessage({
            type: ChatMessageType.AssistantText,
            role: ChatMessageRole.Assistant,
            content: output,
          });
    // Scroll the appended row into view without stealing focus: this is a
    // programmatic add from the Output panel, so unlike the Add-message button
    // path (focus=true) we shouldn't yank the caret into the new editor. For a
    // tool-call add, addMessage returns the last appended row (the final
    // ToolResult placeholder), so we reveal the newest content (LFE-6864).
    scrollToMessage(newMessage.id, false);
    setTimeout(() => setIsAdded(false), 1000);
  };

  useEffect(() => {
    if (scrollAreaRef.current) {
      const scrollElement = scrollAreaRef.current;
      scrollElement.scrollTop = scrollElement.scrollHeight;
    }
  }, [output]);

  const checkIcon = <Check size="sm" />;
  const copyIcon = <Copy size="sm" />;
  const plusIcon = <Plus size="sm" />;

  const copyButton =
    output || outputToolCalls.length > 0 ? (
      <div className="flex items-center gap-1 opacity-50">
        <Button
          size="icon"
          variant={isJson ? "default" : "secondary"}
          onClick={() => {
            setIsJson((prev) => !prev);
          }}
          title="Toggle Input/Output JSON"
        >
          <BracesIcon size="base" />
        </Button>

        <Button
          size="icon"
          variant="secondary"
          onClick={!isCopied ? handleCopy : undefined}
          title="Copy output"
        >
          {isCopied ? checkIcon : copyIcon}
        </Button>

        <Button
          className="flex items-center gap-1 p-0 px-1 whitespace-nowrap"
          variant="secondary"
          onClick={!isAdded ? handleAddAssistantMessage : undefined}
          title="Add as assistant message"
          disabled={isAdded}
        >
          {isAdded ? checkIcon : plusIcon}
          <span className="text-xs">Add to messages</span>
        </Button>
      </div>
    ) : null;

  const retryButton = (
    <DesignSystemButton
      variant="outline"
      size="sm"
      icon={RotateCw}
      text="Retry"
      loading={isStreaming}
      disabled={!hasContent}
      onClick={handleRetry}
    />
  );

  const retryControl = !hasContent ? (
    <DisabledActionTooltip label="Add a message with content to run">
      {retryButton}
    </DisabledActionTooltip>
  ) : (
    retryButton
  );

  return (
    <div className="relative h-full">
      <div
        className="bg-muted h-full overflow-auto rounded-lg"
        ref={scrollAreaRef}
      >
        <div className="bg-muted sticky top-0 z-10 px-3 py-2">
          <div className="flex min-h-7 w-full items-center justify-between gap-2">
            <p className="text-xs font-bold">Output</p>
            <div className="flex items-center gap-1">
              {outputError ? retryControl : null}
              {copyButton}
            </div>
          </div>
        </div>
        <div className="px-3 pb-3">
          {outputError ? (
            <div
              className={
                output || outputReasoning || outputToolCalls.length > 0
                  ? "mb-3"
                  : undefined
              }
            >
              <Banner variant="error">
                <p className="ph-no-capture text-xs wrap-break-word whitespace-pre-wrap">
                  {outputError}
                </p>
              </Banner>
            </div>
          ) : null}
          {outputReasoning && !isJson && (
            <div className="-ml-1">
              <ThinkingBlock content={outputReasoning} />
            </div>
          )}
          <pre className="ph-no-capture text-xs wrap-break-word whitespace-break-spaces">
            {isJson ? outputJson : output}
          </pre>
          {outputToolCalls.length > 0
            ? outputToolCalls.map((toolCall) => (
                <div className="mt-4" key={toolCall.id}>
                  <ToolCallCard toolCall={toolCall} />
                </div>
              ))
            : null}
        </div>
      </div>
    </div>
  );
};
