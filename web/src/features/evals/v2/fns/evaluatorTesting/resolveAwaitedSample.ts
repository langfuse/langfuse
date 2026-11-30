import type {
  AwaitedSampleStep,
  SampleStepContext,
  StepSample,
} from "@/src/features/evals/v2/fns/evaluatorTesting/awaitSampleStep";

/** What a waiting step does now. */
type AwaitedSampleResolution<T> =
  | { status: "waiting" }
  /** The user moved on or the filter changed. The step must be forgotten. */
  | { status: "dropped" }
  | { status: "landed"; sample: T };

/**
 * Resolves a waiting step. It lands on the first sample of its trace once
 * the trace's matches are in. It is dropped when the user moved on or the
 * filter changed, so going back to that sample and filter cannot revive it.
 * Null when no step waits.
 */
export function resolveAwaitedSample<T extends StepSample>(
  awaited: AwaitedSampleStep | null,
  { scope, selectedId, nextTrace }: SampleStepContext,
  samples: T[],
): AwaitedSampleResolution<T> | null {
  if (awaited === null) return null;
  if (
    awaited.scope !== scope ||
    awaited.fromId !== selectedId ||
    awaited.traceId !== nextTrace.id
  ) {
    return { status: "dropped" };
  }
  if (!nextTrace.isSettled) return { status: "waiting" };
  const sample = samples.find(({ traceId }) => traceId === awaited.traceId);
  return sample ? { status: "landed", sample } : { status: "dropped" };
}
