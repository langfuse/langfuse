import { useHaloAutomationTranscript } from "../../../../hooks/useHaloAutomationTranscript";
import { HaloTranscript } from "./HaloTranscript";

export function ConnectedHaloTranscript({
  projectId,
  automationId,
  runId,
  onClose,
}: {
  projectId: string;
  automationId: string;
  runId: string;
  onClose: () => void;
}) {
  const transcript = useHaloAutomationTranscript({
    projectId,
    automationId,
    runId,
  });

  return (
    <HaloTranscript
      messages={transcript.data?.messages}
      error={transcript.error ? "Transcript unavailable." : undefined}
      onClose={onClose}
    />
  );
}
