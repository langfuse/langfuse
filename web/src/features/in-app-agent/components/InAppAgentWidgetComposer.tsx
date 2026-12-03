import { type KeyboardEvent, type SyntheticEvent, useState } from "react";
import { SendHorizontal } from "@langfuse/icons";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Textarea } from "@/src/components/ui/textarea";
import { HaloIcon } from "@/src/features/in-app-agent/components/HaloIcon";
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
}: {
  onSubmitted: () => void;
} & Pick<ReturnType<typeof useInAppAiAgent>, "openAssistant" | "submit">) {
  const [request, setRequest] = useState("");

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

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-card border-border-contrast focus-within:border-foreground/40 focus-within:ring-foreground/10 flex items-end gap-2 rounded-xl border py-1.5 pr-1.5 pl-3 shadow-md focus-within:ring-3"
    >
      <span className="text-muted-foreground flex h-8 shrink-0 items-center self-start">
        <HaloIcon variant="launcher" />
      </span>
      <Textarea
        aria-label="Describe the widget you want"
        autoComplete="off"
        maxLength={2000}
        rows={1}
        placeholder="Ask Halo to create a chart, e.g. p95 latency by model over the last 7 days"
        value={request}
        onChange={(event) => {
          setRequest(event.target.value);
          resizeTextarea(event.currentTarget);
        }}
        onKeyDown={handleKeyDown}
        className="max-h-40 min-h-8 min-w-0 flex-1 resize-none rounded-none border-0 bg-transparent px-0 py-1.5 leading-5 focus-visible:ring-0"
      />
      <IconButton
        type="submit"
        variant="plain"
        icon={SendHorizontal}
        label="Add with Langfuse Halo"
        disabled={!request.trim()}
      />
    </form>
  );
}
