import { useEffect } from "react";
import { Button } from "@/src/components/ui/button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { usePlaygroundContext } from "@/src/features/playground/page/context/PlaygroundProvider";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { Settings } from "@langfuse/icons";
import useLocalStorage from "@/src/components/useLocalStorage";
import { useGlobalRunCount } from "@/src/features/playground/page/hooks/useWindowCoordination";
import { env } from "@/src/env.mjs";
import { STREAMING_PREF_KEY } from "@/src/features/playground/page/storage/keys";
import { captureUnknownError } from "@/src/utils/captureUnknownError";

import { GenerationOutput } from "./GenerationOutput";
import { ChatMessages } from "@/src/components/ChatMessages/ChatMessages";
import { type MessagesContext } from "@/src/components/ChatMessages/types";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  usePanelRef,
} from "@/src/components/ui/resizable";

function getSubmitDisabledReason({
  canExecute,
  hasContent,
}: {
  canExecute: boolean;
  hasContent: boolean;
}): string | undefined {
  if (!canExecute) {
    return "You don't have permission to run the playground";
  }
  if (!hasContent) {
    return "Add a message with content to run";
  }
  return undefined;
}

const SubmitButton = () => {
  const { handleSubmit, isStreaming, hasContent } = usePlaygroundContext();
  const projectId = useProjectIdFromURL();
  const canExecute = useHasProjectAccess({
    projectId,
    scope: "playground:execute",
  });
  const runCount = useGlobalRunCount();
  const defaultStreamingEnabled =
    env.NEXT_PUBLIC_LANGFUSE_PLAYGROUND_STREAMING_ENABLED_DEFAULT === "true";
  const [streamingEnabled, setStreamingEnabled] = useLocalStorage(
    STREAMING_PREF_KEY,
    defaultStreamingEnabled,
  );
  const disabledReason = getSubmitDisabledReason({ canExecute, hasContent });

  const submitButton = (
    <Button
      className="w-full"
      disabled={Boolean(disabledReason)}
      onClick={() => {
        handleSubmit(streamingEnabled).catch((err) =>
          captureUnknownError("playground.run", err),
        );
      }}
      loading={isStreaming}
    >
      <p>{runCount > 1 ? `Submit \u00d7${runCount}` : "Submit"}</p>
    </Button>
  );

  return (
    <div className="flex items-center gap-2">
      <div className="flex-1">
        {disabledReason ? (
          <DisabledActionTooltip label={disabledReason} isFullWidth>
            {submitButton}
          </DisabledActionTooltip>
        ) : (
          submitButton
        )}
      </div>
      <DropdownMenu
        title="Response settings"
        description={
          streamingEnabled
            ? "Real-time response streaming"
            : "Complete response at once"
        }
        disabled={isStreaming}
        placement="bottom-end"
        items={[
          {
            type: "checkbox",
            id: "stream-responses",
            title: "Stream responses",
            checked: streamingEnabled,
            onCheckedChange: setStreamingEnabled,
          },
        ]}
      >
        {({ getTriggerProps }) => (
          <Button
            {...getTriggerProps()}
            aria-label="Response settings"
            variant="ghost"
            size="icon"
            className="h-8 w-8 focus:ring-0 focus:outline-hidden focus-visible:ring-0"
            disabled={isStreaming}
          >
            <Settings size="base" color="default" />
          </Button>
        )}
      </DropdownMenu>
    </div>
  );
};

export const Messages: React.FC<MessagesContext> = (props) => {
  const outputPanelRef = usePanelRef();
  const { runs } = usePlaygroundContext();
  const isMultiRun = runs.length > 1;

  // Repeated runs render a stats bar plus a run carousel; the default 20%
  // output panel forces a manual resize every submission, so grow it once
  // per multi-run batch.
  useEffect(() => {
    if (isMultiRun) {
      outputPanelRef.current?.resize("40%");
    }
  }, [isMultiRun, outputPanelRef]);

  return (
    <div className="flex h-full flex-col space-y-4 pt-2">
      <ResizablePanelGroup orientation="vertical">
        <ResizablePanel minSize="10%">
          <ChatMessages {...props} />
        </ResizablePanel>
        <ResizableHandle withHandle className="bg-transparent" />
        <ResizablePanel
          panelRef={outputPanelRef}
          minSize="20%"
          defaultSize="20%"
          className="flex flex-col space-y-4"
        >
          <GenerationOutput />
        </ResizablePanel>
      </ResizablePanelGroup>
      <SubmitButton />
    </div>
  );
};
