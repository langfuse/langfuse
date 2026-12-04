import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { InAppAgentConversationMessages } from "@/src/features/in-app-agent/components/InAppAgentConversationMessages";
import { getDrawerMessages } from "@/src/features/in-app-agent/components/utils/utils";
import { buildConversationDisplayItems } from "@/src/features/in-app-agent/fns/buildConversationDisplayItems";
import { type RouterOutputs } from "@/src/utils/api";

export function HaloTranscript({
  messages,
  error,
  isRunning,
}: {
  messages:
    | RouterOutputs["inAppAgent"]["automations"]["transcript"]["messages"]
    | undefined;
  error: string | undefined;
  isRunning: boolean;
}) {
  const displayItems = buildConversationDisplayItems(
    getDrawerMessages({ messages: messages ?? [], isRunning, error: null }),
    isRunning,
  );

  return (
    <Dialog title="Run transcript" size="lg" closeLabel="Close" noCapture>
      <Dialog.Body separators="both">
        <FormError announce message={error} />
        {!messages && !error && (
          <p className="text-muted-foreground" role="status">
            Loading transcript…
          </p>
        )}
        {messages && displayItems.length === 0 && !isRunning && !error && (
          <p className="text-muted-foreground">No messages in this run.</p>
        )}
        <InAppAgentConversationMessages
          displayItems={displayItems}
          isExpanded
        />
      </Dialog.Body>
    </Dialog>
  );
}
