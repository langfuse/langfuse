import {
  type KeyboardEvent,
  type SyntheticEvent,
  useRef,
  useState,
} from "react";
import { SendHorizontal, Sparkles } from "@langfuse/icons";

import { Button } from "@/src/components/ui/button";
import { Textarea } from "@/src/components/ui/textarea";
import type { useInAppAiAgent } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";

const MAX_TEXTAREA_HEIGHT_PX = 160;

// Grow the textarea to fit its content up to a cap, then scroll. Driven from the
// change/submit events (no effect): the initiating event owns the DOM sync.
function resizeTextarea(textarea: HTMLTextAreaElement | null) {
  if (!textarea) {
    return;
  }

  textarea.style.height = "auto";
  textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`;
}

const getWidgetCreationPrompt = (request: string) =>
  `Create a dashboard widget for this request and add it to the current dashboard:\n\n${request}\n\nChoose an appropriate data view, metrics, dimensions, filters, and chart type. Briefly explain the plan, then create the widget.`;

export function InAppAgentWidgetComposer({
  onSubmitted,
  openAssistant,
  submit,
  suggestions,
  onSuggestionClick,
}: {
  onSubmitted: () => void;
  /** Starter prompts. With them the composer is a single field, without its titled card. */
  suggestions?: readonly string[];
  onSuggestionClick?: (suggestion: string) => void;
} & Pick<ReturnType<typeof useInAppAiAgent>, "openAssistant" | "submit">) {
  const [request, setRequest] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedRequest = request.trim();

    if (!trimmedRequest) {
      return;
    }

    if (!openAssistant("dashboard_widget")) {
      return;
    }

    const started = await submit(getWidgetCreationPrompt(trimmedRequest), {
      newConversation: true,
      entryPoint: "add-widget-modal",
    });

    if (started) {
      setRequest("");
      onSubmitted();
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  if (suggestions) {
    return (
      <form onSubmit={handleSubmit} className="flex flex-col gap-2">
        <div className="border-input bg-background focus-within:ring-ring flex min-h-11 items-end gap-2 rounded-lg border py-1.5 pr-1.5 pl-3 focus-within:ring-2">
          <span className="text-primary-accent flex h-8 shrink-0 items-center">
            <Sparkles size="base" aria-hidden />
          </span>
          <textarea
            ref={textareaRef}
            aria-label="Describe the widget you want"
            autoComplete="off"
            maxLength={2000}
            rows={1}
            placeholder="Describe the chart you need"
            value={request}
            onChange={(event) => {
              setRequest(event.target.value);
              resizeTextarea(event.currentTarget);
            }}
            onKeyDown={handleKeyDown}
            className="placeholder:text-foreground-tertiary max-h-40 min-h-8 min-w-0 flex-1 resize-none border-0 bg-transparent px-0 py-1.5 text-sm leading-5 shadow-none outline-hidden focus:ring-0"
          />
          <button
            type="submit"
            aria-label="Add with Langfuse Halo"
            disabled={!request.trim()}
            className="bg-muted text-muted-foreground hover:text-foreground focus-visible:ring-ring flex size-8 shrink-0 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50"
          >
            <SendHorizontal size="base" aria-hidden />
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => {
                setRequest(suggestion);
                onSuggestionClick?.(suggestion);
                const textarea = textareaRef.current;
                if (textarea) {
                  textarea.value = suggestion;
                  resizeTextarea(textarea);
                  textarea.focus();
                }
              }}
              className="text-foreground-secondary hover:bg-muted focus-visible:ring-ring h-6 rounded-md border px-2 text-xs focus-visible:ring-2 focus-visible:outline-hidden"
            >
              {suggestion}
            </button>
          ))}
        </div>
      </form>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-muted/30 flex flex-col gap-2 rounded-lg border p-3"
    >
      <div className="flex items-center gap-2 font-bold">
        <Sparkles size="base" />
        Add with Langfuse Halo
      </div>
      <p className="text-muted-foreground text-xs">
        Describe the chart you need. Halo will create it as a widget and add it
        to this dashboard.
      </p>
      <div className="flex items-end gap-2">
        <Textarea
          aria-label="Describe the widget you want"
          autoComplete="off"
          maxLength={2000}
          rows={1}
          placeholder="e.g. Show p95 latency by model over the last 7 days"
          value={request}
          onChange={(event) => {
            setRequest(event.target.value);
            resizeTextarea(event.currentTarget);
          }}
          onKeyDown={handleKeyDown}
          className="max-h-40 min-h-8 resize-none px-2 py-1 leading-5"
        />
        <Button
          type="submit"
          size="icon"
          className="h-8 w-8 shrink-0 rounded-md border"
          variant="outline"
          aria-label="Add with Langfuse Halo"
          disabled={!request.trim()}
        >
          <SendHorizontal size="base" color="default" />
        </Button>
      </div>
    </form>
  );
}
