import { type ReactNode } from "react";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Codeblock } from "@/src/components/design-system/Codeblock/Codeblock";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useLangfuseV4WriteMode } from "@/src/features/organizations/hooks";
import { useCanViewTopics } from "@/src/features/topics/topicsAccess";
import { type TranscriptSource } from "@/src/features/traces/components/InternalTranscriptDialogController";
import { useTopicsTranscript } from "@/src/features/traces/hooks/useTopicsTranscript";

export function TopicsTranscriptDialogController({
  children,
  ...source
}: TranscriptSource & {
  children: (control: { openDialog: (() => void) | undefined }) => ReactNode;
}) {
  const canViewTopics = useCanViewTopics(source.projectId);
  const { isV4 } = useReadPath();
  const v4WriteMode = useLangfuseV4WriteMode();

  if (!canViewTopics || !isV4 || !v4WriteMode || v4WriteMode === "legacy") {
    return children({ openDialog: undefined });
  }

  return (
    <DialogController<TranscriptSource>
      renderDialog={({ state }) => (
        <Dialog
          title="Topics transcript"
          size="lg"
          closeOnInteractionOutside
          noCapture
        >
          <Dialog.Body>
            <div className="flex flex-col gap-4">
              <TopicsTranscriptInspector {...state} />
            </div>
          </Dialog.Body>
        </Dialog>
      )}
    >
      {({ openDialog }) => children({ openDialog: () => openDialog(source) })}
    </DialogController>
  );
}

function TopicsTranscriptInspector(source: TranscriptSource) {
  const query = useTopicsTranscript(source);

  if (query.error) {
    return (
      <Banner variant="error">
        <p className="break-words">{query.error.message}</p>
      </Banner>
    );
  }
  if (!query.data) return <p className="text-xs">Loading transcript…</p>;
  if (query.data.tooLarge) {
    return (
      <Banner variant="warning">
        Topics does not process this trace because it exceeds the Topics trace
        size limit.
      </Banner>
    );
  }
  if (query.data.text === null) {
    return (
      <p className="text-muted-foreground text-xs">
        No Topics transcript available for this trace.
      </p>
    );
  }

  return (
    <>
      {!query.data.hasContent && (
        <Banner variant="warning">
          Topics skips this trace as insufficient input because the transcript
          has no message content.
        </Banner>
      )}
      <Codeblock
        label="Topics transcript"
        language={{ value: "text", label: "Summarizer input" }}
        value={query.data.text}
      />
    </>
  );
}
