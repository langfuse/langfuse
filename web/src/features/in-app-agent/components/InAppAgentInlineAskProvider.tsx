"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useRef,
} from "react";

import { InAppAgentDisabledDialogController } from "@/src/features/in-app-agent/components/InAppAgentDisabledDialogController";
import { useRegisterPageAskField } from "@/src/features/in-app-agent/components/InAppAgentPageAskFieldProvider";
import {
  type InAppAgentEntryPoint,
  useInAppAiAgent,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { useNewConversationRequest } from "@/src/features/in-app-agent/lib/useNewConversationRequest";
import type {
  InAppAgentQuickActionContext,
  InAppAgentStarter,
  InAppAgentSubmitOptions,
} from "@/src/features/in-app-agent/quickActions";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";

/** Where on the page a starter was picked; PostHog only. */
type StarterOrigin = {
  entryPoint: string;
  quickActionCategory?: InAppAgentQuickActionContext;
  position?: number;
};

type FillFromStarter = (
  starter: InAppAgentStarter,
  origin: StarterOrigin,
) => void;

type InlineAskFieldState = {
  request: string;
  setRequest: (request: string) => void;
  /** Starts a new conversation with the request. */
  ask: () => void;
  /** Ref of the textarea the request is typed in. */
  fieldRef: (field: HTMLTextAreaElement | null) => void;
};

// A frame later, after a closing menu has let go of focus, so the field
// keeps it.
function focusNextFrame(field: HTMLTextAreaElement) {
  window.requestAnimationFrame(() => {
    field.focus();
  });
}

const InlineAskFieldContext = createContext<InlineAskFieldState | null>(null);
// Its own context, with a stable value, so a part of the page that only
// offers starters does not render on every keystroke in the field.
const FillFromStarterContext = createContext<FillFromStarter | null>(null);

/**
 * A page's own field for asking the assistant, shared by the field and the
 * parts of the page that fill it in.
 */
export function InAppAgentInlineAskProvider({
  source,
  entryPoint,
  children,
}: {
  source: InAppAgentEntryPoint;
  entryPoint: NonNullable<InAppAgentSubmitOptions["entryPoint"]>;
  children: ReactNode;
}) {
  const { isAiFeaturesOff, submit } = useInAppAiAgent();
  const registerPageAskField = useRegisterPageAskField();
  const { organization } = useQueryProjectOrOrganization();
  const capture = usePostHogClientCapture();
  const fieldElementRef = useRef<HTMLTextAreaElement | null>(null);
  const pickedStarterRef = useRef<{
    starter: InAppAgentStarter;
    origin: StarterOrigin;
  } | null>(null);

  const { request, setRequest, send } = useNewConversationRequest({
    entryPoint,
    submit,
    onStarted: (sentRequest) => {
      const picked = pickedStarterRef.current;
      pickedStarterRef.current = null;

      // An edited starter is a question of the user's own.
      if (picked && sentRequest === picked.starter.prompt.trim()) {
        capture("in_app_agent:quick_action_started", {
          quickActionKey: picked.starter.id,
          ...picked.origin,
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

  const fillFromStarter = useCallback<FillFromStarter>(
    (starter, origin) => {
      pickedStarterRef.current = { starter, origin };
      setRequest(starter.prompt);
      if (fieldElementRef.current) {
        focusNextFrame(fieldElementRef.current);
      }
    },
    [setRequest],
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
        <FillFromStarterContext.Provider value={fillFromStarter}>
          <InlineAskFieldContext.Provider
            value={{
              request,
              setRequest,
              ask: () => {
                if (!request.trim()) {
                  return;
                }

                capture("in_app_agent:entry_point_click", { source });

                if (isAiFeaturesOff) {
                  openDialog(source);
                  return;
                }

                sendRequest();
              },
              fieldRef,
            }}
          >
            {children}
          </InlineAskFieldContext.Provider>
        </FillFromStarterContext.Provider>
      )}
    </InAppAgentDisabledDialogController>
  );
}

export function useInAppAgentInlineAskField() {
  const field = useContext(InlineAskFieldContext);

  if (!field) {
    throw new Error(
      "useInAppAgentInlineAskField needs an InAppAgentInlineAskProvider",
    );
  }

  return field;
}

/** Puts a starter's prompt in the field, replacing its text, and moves the cursor there. */
export function useFillInlineAskFromStarter() {
  const fillFromStarter = useContext(FillFromStarterContext);

  if (!fillFromStarter) {
    throw new Error(
      "useFillInlineAskFromStarter needs an InAppAgentInlineAskProvider",
    );
  }

  return fillFromStarter;
}
