import type {
  AwaitedSampleStep,
  SampleStepContext,
  StepSample,
} from "@/src/features/evals/v2/fns/evaluatorTesting/awaitSampleStep";

/**
 * The sample a waiting step lands on: the first of its trace, once the
 * trace's matches are in. Undefined while it waits, and once the user moved
 * on or the filter changed.
 */
export function resolveAwaitedSample<T extends StepSample>(
  awaited: AwaitedSampleStep | null,
  { scope, selectedId, nextTrace }: SampleStepContext,
  samples: T[],
): T | undefined {
  if (awaited === null) return undefined;
  if (awaited.scope !== scope || awaited.fromId !== selectedId) {
    return undefined;
  }
  if (awaited.traceId !== nextTrace.id || !nextTrace.isSettled) {
    return undefined;
  }
  return samples.find(({ traceId }) => traceId === awaited.traceId);
}
