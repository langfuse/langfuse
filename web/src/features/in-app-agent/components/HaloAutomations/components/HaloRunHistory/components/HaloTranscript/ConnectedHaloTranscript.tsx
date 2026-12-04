import { useHaloAutomationTranscript } from "../../../../hooks/useHaloAutomationTranscript";
import { HaloTranscript } from "./HaloTranscript";

export function ConnectedHaloTranscript({
  projectId,
  automationId,
  runId,
  isOpen,
}: {
  projectId: string;
  automationId: string;
  runId: string;
  isOpen: boolean;
}) {
  const transcript = useHaloAutomationTranscript(
    { projectId, automationId, runId },
    isOpen,
  );

  return (
    <HaloTranscript
      messages={transcript.data?.messages}
      isRunning={transcript.data?.isRunning ?? false}
      error={transcript.error ? "Transcript unavailable." : undefined}
    />
  );
}
