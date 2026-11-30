export type StepSample = { id: string; traceId?: string | null };

/** Where the user is in the sample list. */
export type SampleStepContext = {
  /** Identifies the filter and search the samples match. */
  scope: string;
  selectedId: string | null;
  /** The trace after the selected sample's, and whether its matches are loaded. */
  nextTrace: { id: string | null; isSettled: boolean };
};

/** A step into the next trace that waits for that trace's matches. */
export type AwaitedSampleStep = {
  scope: string;
  fromId: string | null;
  traceId: string;
};

/**
 * Whether a step to `target` has to wait. A step into the next trace waits
 * while that trace's matches load, so it lands on the trace's first match and
 * none slots in ahead of it later. Null when the step can go ahead.
 */
export function awaitSampleStep(
  target: StepSample | null,
  { scope, selectedId, nextTrace }: SampleStepContext,
): AwaitedSampleStep | null {
  if (target === null || nextTrace.id === null || nextTrace.isSettled) {
    return null;
  }
  return target.traceId === nextTrace.id
    ? { scope, fromId: selectedId, traceId: nextTrace.id }
    : null;
}
