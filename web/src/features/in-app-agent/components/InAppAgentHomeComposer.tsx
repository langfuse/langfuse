"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/router";

import { EnableAiFeaturesDialogController } from "@/src/features/ai-features/components/EnableAiFeaturesDialogController";
import { InAppAgentHomeComposerView } from "@/src/features/in-app-agent/components/InAppAgentHomeComposerView";
import { useInAppAiAgent } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { useHomeSearchResults } from "@/src/features/in-app-agent/lib/useHomeSearchResults";
import { useNewConversationRequest } from "@/src/features/in-app-agent/lib/useNewConversationRequest";
import type {
  InAppAgentQuickActionContext,
  InAppAgentStarter,
} from "@/src/features/in-app-agent/quickActions";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useDebounce } from "@/src/hooks/useDebounce";

// A frame later, after a closing menu has let go of focus, so the field
// keeps it.
function focusNextFrame(field: HTMLTextAreaElement) {
  window.requestAnimationFrame(() => {
    field.focus();
  });
}

/**
 * Home's entry to Halo and to things by name: asking redirects to the
 * conversation under Halo, a picked result opens its page.
 */
export function InAppAgentHomeComposer({
  onFieldGrowthChange,
}: {
  onFieldGrowthChange?: (growthPx: number) => void;
}) {
  const { isAiFeaturesOff, setOpen, submit } = useInAppAiAgent();
  const { organization, project } = useQueryProjectOrOrganization();
  const router = useRouter();
  const capture = usePostHogClientCapture();
  const fieldElementRef = useRef<HTMLTextAreaElement | null>(null);
  const pickedStarterRef = useRef<{
    starter: InAppAgentStarter;
    context: InAppAgentQuickActionContext;
    position: number;
  } | null>(null);

  const [debouncedRequest, setDebouncedRequest] = useState("");
  const debounceRequest = useDebounce(setDebouncedRequest, 300, false);

  const { request, setRequest, send } = useNewConversationRequest({
    entryPoint: "home_composer",
    submit,
    onAfterStart: (sentRequest) => {
      // The field is empty again, so the search it fed starts over too.
      debounceRequest.cancel();
      setDebouncedRequest("");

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

  const changeRequest = (nextRequest: string) => {
    setRequest(nextRequest);
    debounceRequest(nextRequest);
  };

  const results = useHomeSearchResults(project?.id, request, debouncedRequest);

  const sendRequest = () => {
    send()
      .then((started) => {
        // A refused request (e.g. rate-limited) stays in the Ask box; open the
        // docked window so the user sees why it did not start.
        if (!started) {
          setOpen(true);
        }
      })
      .catch(() => undefined);
  };

  return (
    // With AI features off the request stays in the field and is sent once
    // they are turned on from the dialog.
    <EnableAiFeaturesDialogController
      organizationId={organization?.id}
      onEnabled={sendRequest}
    >
      {({ openDialog }) => (
        <InAppAgentHomeComposerView
          request={request}
          onRequestChange={changeRequest}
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
          askInputRef={(field) => {
            fieldElementRef.current = field;
          }}
          onFieldGrowthChange={onFieldGrowthChange}
          results={results}
          onResultOpen={(url) => {
            router.push(url).catch(() => undefined);
          }}
          onStarterPick={(starter, { context, position }) => {
            pickedStarterRef.current = { starter, context, position };
            changeRequest(starter.prompt);
            if (fieldElementRef.current) {
              focusNextFrame(fieldElementRef.current);
            }
          }}
        />
      )}
    </EnableAiFeaturesDialogController>
  );
}
