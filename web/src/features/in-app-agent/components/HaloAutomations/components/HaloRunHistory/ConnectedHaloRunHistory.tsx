import { useMemo } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { useHaloAutomationHistory } from "../../hooks/useHaloAutomationHistory";
import { ConnectedHaloTranscript } from "./components/HaloTranscript/ConnectedHaloTranscript";

import { HaloRunTable } from "./components/HaloRunTable/HaloRunTable";

export function ConnectedHaloRunHistory({
  projectId,
  automationId,
}: {
  projectId: string;
  automationId: string;
}) {
  const history = useHaloAutomationHistory({ projectId, automationId });
  const data = useMemo(() => {
    if (history.error) {
      return { status: "error", error: history.error.message } as const;
    }
    if (!history.data) {
      return { status: "loading" } as const;
    }
    return {
      status: "success",
      data: history.data.pages.flatMap((page) => page.runs),
    } as const;
  }, [history.data, history.error]);

  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold">Run history</h2>
      <DialogController<string>
        renderDialog={({ state: runId, isOpen }) => (
          <ConnectedHaloTranscript
            projectId={projectId}
            automationId={automationId}
            runId={runId}
            isOpen={isOpen}
          />
        )}
      >
        {({ openDialog }) => (
          <HaloRunTable data={data} onViewTranscript={openDialog} />
        )}
      </DialogController>
      {history.hasNextPage && (
        <Button
          variant="outline"
          text="Load more"
          loading={history.isFetchingNextPage}
          onClick={async () => {
            await history.fetchNextPage();
          }}
        />
      )}
    </section>
  );
}
