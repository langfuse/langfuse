import { ObservationType } from "@langfuse/shared";
import {
  type AgentGraphDataResponse,
  LANGFUSE_START_NODE_NAME,
  LANGFUSE_END_NODE_NAME,
} from "./types";

function takeNextStepGroup(
  observations: AgentGraphDataResponse[],
  timestampCache: Map<string, { start: number; end: number }>,
): {
  cleanedGroup: AgentGraphDataResponse[];
  unprocessed: AgentGraphDataResponse[];
} {
  // create observation group and put the beginning observation in it
  const currentGroup = [observations[0]];
  const remainingObs = observations.slice(1);

  // Track max end time for early termination optimization
  let maxGroupEndTime = timestampCache.get(observations[0].id)!.end;

  // loop through all remaining observations that are not added to any group yet
  for (const obs of remainingObs) {
    const obsStart = timestampCache.get(obs.id)!.start;

    // Optimization: early break if current observation starts after all current group members finish
    if (obsStart >= maxGroupEndTime) {
      break;
    }

    // if observation starts before any observations in current group finished, add it to the current group
    const startsBeforeAnyFinishes = currentGroup.some((groupObs) => {
      const groupEnd = timestampCache.get(groupObs.id)!.end;
      return obsStart < groupEnd;
    });

    if (startsBeforeAnyFinishes) {
      currentGroup.push(obs);
      // Update max end time for this group
      const obsEnd = timestampCache.get(obs.id)!.end;
      if (obsEnd > maxGroupEndTime) {
        maxGroupEndTime = obsEnd;
      }
    }
  }

  const cleanedGroup: AgentGraphDataResponse[] = [];
  // Track unprocessed incrementally during cleanup phase
  const processedIds = new Set<string>();

  // build final current group. check if observation doesn't start after any finishes, only then add it
  currentGroup.forEach((obs) => {
    const obsStart = timestampCache.get(obs.id)!.start;

    const startsAfterAnyOtherFinishes = currentGroup.some((otherObs) => {
      if (otherObs === obs) return false;

      const otherEnd = timestampCache.get(otherObs.id)!.end;
      return obsStart > otherEnd; // handle simultaneous events gracefully
    });

    if (!startsAfterAnyOtherFinishes) {
      cleanedGroup.push(obs);
      processedIds.add(obs.id);
    }
  });

  // Inverted or otherwise invalid time ranges can cause cleanup to remove every
  // observation. Keep the original group so grouping always makes progress.
  if (cleanedGroup.length === 0) {
    cleanedGroup.push(...currentGroup);
    currentGroup.forEach((o) => processedIds.add(o.id));
  }

  return {
    cleanedGroup,
    unprocessed: observations.filter((obs) => !processedIds.has(obs.id)),
  };
}

function buildStepGroups(
  observations: AgentGraphDataResponse[],
  timestampCache: Map<string, { start: number; end: number }>,
): AgentGraphDataResponse[][] {
  const stepGroups: AgentGraphDataResponse[][] = [];
  let remaining = observations;

  // Iterative so a long sequential chain (one group per observation) cannot
  // overflow the call stack.
  while (remaining.length > 0) {
    const remainingCount = remaining.length;
    const { cleanedGroup, unprocessed } = takeNextStepGroup(
      remaining,
      timestampCache,
    );

    if (cleanedGroup.length === 0 || unprocessed.length >= remainingCount) {
      stepGroups.push([remaining[0]]);
      remaining = remaining.slice(1);
      continue;
    }

    stepGroups.push(cleanedGroup);
    remaining = unprocessed;
  }

  return stepGroups;
}

type StepViolation = {
  id: string;
  step: number;
  requiredMinStep: number;
};

// Lowest power of two that divides index. Fenwick trees step by this.
function lowestSetBit(index: number): number {
  let bit = 1;
  while (index % (bit * 2) === 0) bit *= 2;
  return bit;
}

// How many sorted thresholds are <= step.
function countSortedThrough(sorted: readonly number[], step: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (sorted[mid] <= step) low = mid + 1;
    else high = mid;
  }
  return low;
}

function collectStepViolations(
  result: AgentGraphDataResponse[],
  obsMap: Map<string, AgentGraphDataResponse>,
): StepViolation[] {
  const violations: StepViolation[] = [];
  for (const obs of result) {
    if (!obs.parentObservationId || obs.step === null) continue;
    const parent = obsMap.get(obs.parentObservationId);
    if (!parent || parent.step === null) continue;
    const requiredMinStep = parent.step + 1;
    if (obs.step < requiredMinStep) {
      violations.push({ id: obs.id, step: obs.step, requiredMinStep });
    }
  }
  return violations;
}

// Parent links are fixed for the whole assignment. A cycle (other than a
// self-parent) is not a forest, so subtree counts would not match the
// ancestor walk.
function hasParentCycle(obsMap: Map<string, AgentGraphDataResponse>): boolean {
  const settled = new Set<string>();
  for (const start of obsMap.keys()) {
    if (settled.has(start)) continue;
    const trail = new Set<string>();
    let currentId = start;
    while (!settled.has(currentId)) {
      if (trail.has(currentId)) return true;
      trail.add(currentId);
      const parentId = obsMap.get(currentId)?.parentObservationId;
      if (!parentId || parentId === currentId || !obsMap.has(parentId)) break;
      currentId = parentId;
    }
    for (const id of trail) settled.add(id);
  }
  return false;
}

function listedExcludedThrough(
  obsMap: Map<string, AgentGraphDataResponse>,
  violations: StepViolation[],
): (id: string, step: number) => number {
  const thresholdsById = new Map<string, number[]>();
  const push = (id: string, threshold: number) => {
    const thresholds = thresholdsById.get(id);
    if (thresholds) thresholds.push(threshold);
    else thresholdsById.set(id, [threshold]);
  };

  for (const violation of violations) {
    // The violating id takes the child move, not a +1, so it is excluded
    // from the forward count. Ancestors are not pushed by this violation.
    const seen = new Set<string>();
    push(violation.id, violation.requiredMinStep);
    seen.add(violation.id);
    let current = obsMap.get(violation.id);
    while (current?.parentObservationId) {
      const parentId = current.parentObservationId;
      if (seen.has(parentId)) break;
      seen.add(parentId);
      push(parentId, violation.requiredMinStep);
      current = obsMap.get(parentId);
    }
  }

  for (const thresholds of thresholdsById.values()) {
    thresholds.sort((a, b) => a - b);
  }

  return (id, step) => {
    const thresholds = thresholdsById.get(id);
    return thresholds ? countSortedThrough(thresholds, step) : 0;
  };
}

// Descendant violation thresholds, for a parent forest with one row per id.
// A node's exclusion at its step is how many of those thresholds are <= the step.
function forestExcludedThrough(
  obsMap: Map<string, AgentGraphDataResponse>,
  violations: StepViolation[],
): ((id: string, step: number) => number) | null {
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  for (const [id, obs] of obsMap) {
    const parentId = obs.parentObservationId;
    if (parentId && parentId !== id && obsMap.has(parentId)) {
      const kids = children.get(parentId);
      if (kids) kids.push(id);
      else children.set(parentId, [id]);
    } else {
      roots.push(id);
    }
  }

  const tin = new Map<string, number>();
  const tout = new Map<string, number>();
  let timer = 0;
  for (const root of roots) {
    const stack: { id: string; next: number }[] = [{ id: root, next: 0 }];
    if (tin.has(root)) continue;
    tin.set(root, ++timer);
    let cyclic = false;
    while (stack.length > 0 && !cyclic) {
      const frame = stack[stack.length - 1];
      const kids = children.get(frame.id);
      if (kids && frame.next < kids.length) {
        const child = kids[frame.next++];
        if (tin.has(child)) {
          cyclic = true;
          break;
        }
        tin.set(child, ++timer);
        stack.push({ id: child, next: 0 });
      } else {
        tout.set(frame.id, timer);
        stack.pop();
      }
    }
    if (cyclic) return null;
  }
  if (tin.size !== obsMap.size) return null;

  type SweepEvent = {
    threshold: number;
    kind: 0 | 1;
    index: number;
    end: number;
    id?: string;
  };
  const sweep: SweepEvent[] = [];
  for (const violation of violations) {
    const index = tin.get(violation.id);
    if (index === undefined) return null;
    sweep.push({
      threshold: violation.requiredMinStep,
      kind: 0,
      index,
      end: index,
    });
  }
  for (const [id, obs] of obsMap) {
    if (obs.step === null) continue;
    const index = tin.get(id);
    const end = tout.get(id);
    if (index === undefined || end === undefined) return null;
    sweep.push({ threshold: obs.step, kind: 1, index, end, id });
  }
  sweep.sort((a, b) => a.threshold - b.threshold || a.kind - b.kind);

  const tree = new Array<number>(timer + 1).fill(0);
  const add = (index: number) => {
    for (let i = index; i < tree.length; i += lowestSetBit(i)) tree[i] += 1;
  };
  const prefix = (index: number) => {
    let sum = 0;
    for (let i = index; i > 0; i -= lowestSetBit(i)) sum += tree[i];
    return sum;
  };

  const excludedAtStep = new Map<string, number>();
  for (const event of sweep) {
    if (event.kind === 0) {
      add(event.index);
      continue;
    }
    const descendants =
      event.end > event.index ? prefix(event.end) - prefix(event.index) : 0;
    if (event.id !== undefined) excludedAtStep.set(event.id, descendants);
  }

  return (id) => excludedAtStep.get(id) ?? 0;
}

function accumulateStepAdjustments(
  result: AgentGraphDataResponse[],
  sortedThresholds: readonly number[],
  childShift: ReadonlyMap<string, number>,
  excludedThrough: (id: string, step: number) => number,
): Map<string, number> {
  const stepsById = new Map<string, number[]>();
  for (const obs of result) {
    if (obs.step === null) continue;
    const steps = stepsById.get(obs.id);
    if (steps) steps.push(obs.step);
    else stepsById.set(obs.id, [obs.step]);
  }

  const adjustments = new Map<string, number>();
  for (const [id, steps] of stepsById) {
    const shift = childShift.get(id) ?? 0;
    let total = 0;
    for (const step of steps) {
      total +=
        countSortedThrough(sortedThresholds, step) -
        excludedThrough(id, step) +
        shift;
    }
    if (total !== 0) adjustments.set(id, total);
  }
  return adjustments;
}

// One pass of "child step >= parent step + 1". Each violation moves that child
// to the parent's step + 1 and shifts every later observation forward once,
// except the child's ancestors. Threshold counts are a binary search, so the
// pass is O(n log v) on a parent forest instead of walking every observation
// for every violation.
function applyParentChildStepConstraints(
  result: AgentGraphDataResponse[],
): AgentGraphDataResponse[] {
  const obsMap = new Map(result.map((obs) => [obs.id, obs]));
  const violations = collectStepViolations(result, obsMap);
  if (violations.length === 0) return result;

  const sortedThresholds = violations
    .map((violation) => violation.requiredMinStep)
    .sort((a, b) => a - b);
  const childShift = new Map<string, number>();
  for (const violation of violations) {
    childShift.set(
      violation.id,
      (childShift.get(violation.id) ?? 0) +
        (violation.requiredMinStep - violation.step),
    );
  }

  const forest =
    obsMap.size === result.length && !hasParentCycle(obsMap)
      ? forestExcludedThrough(obsMap, violations)
      : null;
  const excludedThrough = forest ?? listedExcludedThrough(obsMap, violations);
  const adjustments = accumulateStepAdjustments(
    result,
    sortedThresholds,
    childShift,
    excludedThrough,
  );

  return result.map((obs) => ({
    ...obs,
    step:
      obs.step !== null ? obs.step + (adjustments.get(obs.id) || 0) : obs.step,
  }));
}

function assignGlobalTimingSteps(
  data: AgentGraphDataResponse[],
): AgentGraphDataResponse[] {
  const dataCopy: AgentGraphDataResponse[] = [];
  const timestampCache = new Map<string, { start: number; end: number }>();
  for (const obs of data) {
    const obsCopy = { ...obs };
    dataCopy.push(obsCopy);
    timestampCache.set(obs.id, {
      start: new Date(obs.startTime).getTime(),
      end: obs.endTime
        ? new Date(obs.endTime).getTime()
        : new Date(obs.startTime).getTime(),
    });
  }

  // sort observations by start time
  const sortedObs = [...dataCopy].sort(
    (a, b) => timestampCache.get(a.id)!.start - timestampCache.get(b.id)!.start,
  );

  const stepGroups = buildStepGroups(sortedObs, timestampCache);

  // assign step numbers and flatten
  let result: AgentGraphDataResponse[] = [];
  stepGroups.forEach((group, stepIndex) => {
    group.forEach((obs) => {
      obs.step = stepIndex + 1;
      obs.node = obs.name;
      result.push(obs);
    });
  });

  // apply span parent-child step constraint: any child must be at least parent_step + 1
  // any step groups down the line will be pushed down by the same amount
  let constraintViolations = true;
  let iterationCount = 0;
  const MAX_ITERATIONS = 1500;

  while (constraintViolations) {
    iterationCount++;

    if (iterationCount > MAX_ITERATIONS) {
      console.debug("Aborting graph processing due to excessive iterations.");
      break;
    }

    const adjusted = applyParentChildStepConstraints(result);
    if (adjusted === result) {
      constraintViolations = false;
      break;
    }
    constraintViolations = true;
    result = adjusted;
  }

  return result;
}

function addLangfuseSystemNodes(
  data: AgentGraphDataResponse[],
): AgentGraphDataResponse[] {
  const systemNodes: AgentGraphDataResponse[] = [];

  // Find the top-level parent for system node mapping
  const topLevelObs = data.find((obs) => !obs.parentObservationId);

  // Use deterministic timestamp to avoid infinite re-renders
  const systemTimestamp = "2024-01-01T00:00:00.000Z";

  // Add __start_lf__ node at step 0
  systemNodes.push({
    id: LANGFUSE_START_NODE_NAME,
    name: LANGFUSE_START_NODE_NAME,
    node: LANGFUSE_START_NODE_NAME,
    step: 0,
    parentObservationId: topLevelObs?.parentObservationId || null,
    startTime: systemTimestamp,
    endTime: systemTimestamp,
    observationType: "LANGGRAPH_SYSTEM",
  });

  // Add __end_lf__ node at max step + 1
  const maxStep = Math.max(...data.map((obs) => obs.step || 0));
  systemNodes.push({
    id: LANGFUSE_END_NODE_NAME,
    name: LANGFUSE_END_NODE_NAME,
    node: LANGFUSE_END_NODE_NAME,
    step: maxStep + 1,
    parentObservationId: topLevelObs?.parentObservationId || null,
    startTime: systemTimestamp,
    endTime: systemTimestamp,
    observationType: "LANGGRAPH_SYSTEM",
  });

  return [...data, ...systemNodes];
}

export function buildStepData(
  agentGraphData: AgentGraphDataResponse[],
): AgentGraphDataResponse[] {
  // for now, we don't want to show SPAN/EVENTs in our agent graphs
  // TODO: move this filter to a separate function
  const filteredData = agentGraphData.filter(
    (item) =>
      // Just not show events for now
      // item.observationType !== ObservationType.SPAN &&
      // item.observationType !== ObservationType.GENERATION &&
      item.observationType !== ObservationType.EVENT,
  );

  // Assign step numbers based on global timing analysis
  const dataWithSteps = assignGlobalTimingSteps(filteredData);

  // Add Langfuse system nodes to make it consistent with LangGraph path
  const dataWithSystemNodes = addLangfuseSystemNodes(dataWithSteps);

  return dataWithSystemNodes;
}
