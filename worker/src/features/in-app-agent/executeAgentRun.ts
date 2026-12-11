import { createAgUiStream } from "./runtime/agent";

export async function executeAgentRun(
  params: Parameters<typeof createAgUiStream>[0],
  onStreamStarted?: () => void,
): Promise<void> {
  const stream = await createAgUiStream(params);
  onStreamStarted?.();
  const reader = stream.getReader();
  try {
    // Background runs persist their events through callbacks. Drain the frames
    // to drive execution and surface stream errors to the run's finalizer.
    while (!(await reader.read()).done) {
      // There is no transport consumer.
    }
  } finally {
    reader.releaseLock();
  }
}
