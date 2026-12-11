import { useState } from "react";

import type { InAppAgentSubmitOptions } from "@/src/features/in-app-agent/quickActions";

export const IN_APP_AGENT_REQUEST_MAX_LENGTH = 2000;

/**
 * The text of a request field that starts a fresh conversation. The field
 * keeps its text until the run has started, so a refused request is not lost.
 */
export function useNewConversationRequest({
  entryPoint,
  buildPrompt,
  begin,
  submit,
  onStarted,
}: {
  entryPoint: NonNullable<InAppAgentSubmitOptions["entryPoint"]>;
  /** Wraps the typed request into the prompt that is sent. */
  buildPrompt?: (request: string) => string;
  /**
   * Runs before sending; false holds the request back. `sendHeld` sends the
   * held request later without running `begin` again.
   */
  begin: (sendHeld: () => void) => boolean;
  submit: (
    content: string,
    options?: InAppAgentSubmitOptions,
  ) => Promise<boolean>;
  onStarted?: (sentRequest: string) => void;
}) {
  const [request, setRequest] = useState("");

  const sendNow = async (sentRequest: string) => {
    const started = await submit(
      buildPrompt ? buildPrompt(sentRequest) : sentRequest,
      { newConversation: true, entryPoint },
    );

    if (started) {
      setRequest("");
      onStarted?.(sentRequest);
    }
  };

  const send = async () => {
    const sentRequest = request.trim();

    if (!sentRequest) {
      return;
    }

    const sendHeld = () => {
      sendNow(sentRequest).catch(() => undefined);
    };

    if (begin(sendHeld)) {
      await sendNow(sentRequest);
    }
  };

  return { request, setRequest, send };
}
