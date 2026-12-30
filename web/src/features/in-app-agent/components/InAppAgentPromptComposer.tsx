import { type KeyboardEvent, type SyntheticEvent } from "react";
import { SendHorizontal } from "@langfuse/icons";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Textarea } from "@/src/components/ui/textarea";
import { HaloIcon } from "@/src/features/in-app-agent/components/HaloIcon";
import type {
  InAppAgentEntryPoint,
  useInAppAiAgent,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { commitsImeComposition } from "@/src/utils/commitsImeComposition.pure";
import {
  IN_APP_AGENT_REQUEST_MAX_LENGTH,
  useNewConversationRequest,
} from "@/src/features/in-app-agent/lib/useNewConversationRequest";
import type { InAppAgentSubmitOptions } from "@/src/features/in-app-agent/quickActions";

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

/** A slim request field that starts a fresh Halo conversation with the built prompt. */
export function InAppAgentPromptComposer({
  label,
  placeholder,
  submitLabel,
  source,
  entryPoint,
  buildPrompt,
  disabled = false,
  onSubmitted,
  openAssistant,
  submit,
}: {
  /** Accessible name of the request field. */
  label: string;
  placeholder: string;
  /** Accessible name of the send button. */
  submitLabel: string;
  source: InAppAgentEntryPoint;
  entryPoint: NonNullable<InAppAgentSubmitOptions["entryPoint"]>;
  buildPrompt: (request: string) => string;
  /** Blocks sending; the request can still be typed. */
  disabled?: boolean;
  onSubmitted: () => void;
} & Pick<ReturnType<typeof useInAppAiAgent>, "openAssistant" | "submit">) {
  const { request, setRequest, send } = useNewConversationRequest({
    entryPoint,
    buildPrompt,
    onBeforeSend: () => openAssistant(source),
    submit,
    onAfterStart: () => {
      onSubmitted();
    },
  });

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!disabled) {
      await send();
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !commitsImeComposition(event.nativeEvent)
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
        <HaloIcon variant="field" />
      </span>
      <Textarea
        aria-label={label}
        autoComplete="off"
        maxLength={IN_APP_AGENT_REQUEST_MAX_LENGTH}
        rows={1}
        placeholder={placeholder}
        value={request}
        onChange={(event) => {
          setRequest(event.target.value);
          resizeTextarea(event.currentTarget);
        }}
        onKeyDown={handleKeyDown}
        className="max-h-40 min-h-8 min-w-0 flex-1 resize-none rounded-none border-0 bg-transparent px-0 py-1.5 leading-5 focus-visible:ring-0"
      />
      {/* Centred on the last line of the field. */}
      <span className="flex h-8 shrink-0 items-center">
        <IconButton
          type="submit"
          variant="plain"
          icon={SendHorizontal}
          label={submitLabel}
          disabled={disabled || !request.trim()}
        />
      </span>
    </form>
  );
}
