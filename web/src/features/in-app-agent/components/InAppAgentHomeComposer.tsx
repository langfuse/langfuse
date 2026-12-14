"use client";

import { useCallback, useRef } from "react";

import { InAppAgentDisabledDialogController } from "@/src/features/in-app-agent/components/InAppAgentDisabledDialogController";
import { InAppAgentHomeComposerView } from "@/src/features/in-app-agent/components/InAppAgentHomeComposerView";
import { useRegisterPageAskField } from "@/src/features/in-app-agent/components/InAppAgentPageAskFieldProvider";
import { useInAppAiAgent } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { useNewConversationRequest } from "@/src/features/in-app-agent/lib/useNewConversationRequest";
import type {
  InAppAgentQuickActionContext,
  InAppAgentStarter,
} from "@/src/features/in-app-agent/quickActions";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";

// A frame later, after a closing menu has let go of focus, so the field
// keeps it.
function focusNextFrame(field: HTMLTextAreaElement) {
  window.requestAnimationFrame(() => {
    field.focus();
  });
}

/** Home's entry to Halo: asking here opens the conversation in full page. */
export function InAppAgentHomeComposer() {
  const { isAiFeaturesOff, submit } = useInAppAiAgent();
  const registerPageAskField = useRegisterPageAskField();
  const { organization } = useQueryProjectOrOrganization();
  const capture = usePostHogClientCapture();
  const fieldElementRef = useRef<HTMLTextAreaElement | null>(null);
  const pickedStarterRef = useRef<{
    starter: InAppAgentStarter;
    context: InAppAgentQuickActionContext;
    position: number;
  } | null>(null);

  const { request, setRequest, send } = useNewConversationRequest({
    entryPoint: "home_composer",
    submit,
    onAfterStart: (sentRequest) => {
      const picked = pickedStarterRef.current;
      pickedStarterRef.current = null;

      // An edited starter is a question of the user's own.
      if (picked && sentRequest === picked.starter.prompt.trim()) {
        capture("in_app_agent:quick_action_started", {
          quickActionKey: picked.starter.id,
          entryPoint: "home_composer",
          quickActionCategory: picked.context,
          position: picked.position,
        });
      }
    },
  });

  const fieldRef = useCallback(
    (field: HTMLTextAreaElement | null) => {
      fieldElementRef.current = field;
      registerPageAskField(
        field
          ? {
              focus: () => {
                focusNextFrame(field);
              },
            }
          : null,
      );
    },
    [registerPageAskField],
  );

  const sendRequest = () => {
    send().catch(() => undefined);
  };

  return (
    // With AI features off the request stays in the field and is sent once
    // they are turned on from the dialog.
    <InAppAgentDisabledDialogController
      organizationId={organization?.id}
      onEnabled={sendRequest}
    >
      {({ openDialog }) => (
        <InAppAgentHomeComposerView
          request={request}
          onRequestChange={setRequest}
          onAsk={() => {
            if (!request.trim()) {
              return;
            }

            capture("in_app_agent:entry_point_click", {
              source: "home_composer",
            });

            if (isAiFeaturesOff) {
              openDialog("home_composer");
              return;
            }

            sendRequest();
          }}
          askInputRef={fieldRef}
          onStarterPick={(starter, { context, position }) => {
            pickedStarterRef.current = { starter, context, position };
            setRequest(starter.prompt);
            if (fieldElementRef.current) {
              focusNextFrame(fieldElementRef.current);
            }
          }}
        />
      )}
    </InAppAgentDisabledDialogController>
  );
}
