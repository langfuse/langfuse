import { useMemo, useState } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { useHaloAutomationHistory } from "../../useHaloAutomationHistory";
import { ConnectedHaloTranscript } from "./components/ConnectedHaloTranscript/ConnectedHaloTranscript";

import { HaloRunTable } from "./components/HaloRunTable/HaloRunTable";

export function ConnectedHaloRunHistory({
  projectId,
  automationId,
}: {
  projectId: string;
  automationId: string;
}) {
  const [runId, setRunId] = useState<string>();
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
      <h2>Run history</h2>
      <HaloRunTable data={data} onViewTranscript={setRunId} />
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
      {runId && (
        <ConnectedHaloTranscript
          key={runId}
          projectId={projectId}
          automationId={automationId}
          runId={runId}
          onClose={() => {
            setRunId(undefined);
          }}
        />
      )}
    </section>
  );
}
