import type { TopicDefinition } from "@langfuse/shared/topics";
import {
  type TopicEmbedding,
  classifyTopic,
  createTopicClassifier,
  normalizeVector,
} from "./classifier";
import { createEventLoopYielder } from "./event-loop";

type Membership = {
  traceId: string;
  topicVersionId: string | null;
};

function membershipIndex(
  rows: readonly Membership[],
  topics: readonly Pick<TopicDefinition, "topicVersionId">[],
) {
  const ids = new Set(topics.map((topic) => topic.topicVersionId));
  const result = new Map<string, Membership>();
  for (const row of rows) {
    if (row.topicVersionId !== null && !ids.has(row.topicVersionId))
      throw new Error("Topic membership references an unknown version");
    const previous = result.get(row.traceId);
    if (previous && previous.topicVersionId !== row.topicVersionId)
      throw new Error("Topic cohort contains conflicting memberships");
    result.set(row.traceId, row);
  }
  return result;
}

function cosineDistance(left: number[], right: number[]) {
  if (left.length !== right.length)
    throw new Error("Topic embedding dimensions differ");
  const a = normalizeVector(left);
  const b = normalizeVector(right);
  return Math.max(
    0,
    Math.min(2, 1 - a.reduce((sum, x, i) => sum + x * b[i], 0)),
  );
}

/**
 * Matches final serving memberships, independently of cluster labels and names.
 * These conservative PoC thresholds are provisional: at least 80% of both common
 * populations must agree, with 10 anchors (3 exploratory) and half of the old
 * population still represented. Material branches need 5 anchors (3 exploratory)
 * and 20% of either common population. After a split or merge, only the dominant
 * successor keeps the old identity (inheritDominantSuccessors); other children start new IDs.
 */
export function matchTopicContinuity<
  T extends Pick<
    TopicDefinition,
    "topicVersionId" | "topicId" | "centroid" | "metadata"
  >,
>(input: {
  previousTopics: readonly TopicDefinition[];
  candidateTopics: readonly T[];
  previousMemberships: readonly Membership[];
  candidateMemberships: readonly Membership[];
  exploratory: boolean;
  compatibleEmbeddingSpace: boolean;
}): T[] {
  const previous = membershipIndex(
    input.previousMemberships,
    input.previousTopics,
  );
  const candidate = membershipIndex(
    input.candidateMemberships,
    input.candidateTopics,
  );
  const oldTotal = new Map<string, number>();
  const oldCommon = new Map<string, number>();
  const newCommon = new Map<string, number>();
  const overlaps = new Map<string, Map<string, number>>();
  const increment = (counts: Map<string, number>, id: string | null) => {
    if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
  };
  for (const [key, row] of previous) {
    increment(oldTotal, row.topicVersionId);
    const current = candidate.get(key);
    if (!current) continue;
    increment(oldCommon, row.topicVersionId);
    increment(newCommon, current.topicVersionId);
    if (row.topicVersionId === null || current.topicVersionId === null)
      continue;
    const counts =
      overlaps.get(current.topicVersionId) ?? new Map<string, number>();
    increment(counts, row.topicVersionId);
    overlaps.set(current.topicVersionId, counts);
  }
  const minimumShared = input.exploratory ? 3 : 10;
  const minimumBranch = input.exploratory ? 3 : 5;
  const pairs = input.candidateTopics.flatMap((current) =>
    input.previousTopics.flatMap((old) => {
      const sharedCount =
        overlaps.get(current.topicVersionId)?.get(old.topicVersionId) ?? 0;
      if (!sharedCount) return [];
      const previousCoverage = sharedCount / oldCommon.get(old.topicVersionId)!;
      const candidateCoverage =
        sharedCount / newCommon.get(current.topicVersionId)!;
      return [
        {
          previousTopic: old,
          candidateId: current.topicVersionId,
          sharedCount,
          previousCoverage,
          candidateCoverage,
          commonAnchorCoverage:
            oldCommon.get(old.topicVersionId)! /
            oldTotal.get(old.topicVersionId)!,
          centroidDistance: input.compatibleEmbeddingSpace
            ? cosineDistance(old.centroid, current.centroid)
            : null,
          material:
            sharedCount >= minimumBranch &&
            (previousCoverage >= 0.2 || candidateCoverage >= 0.2),
        },
      ];
    }),
  );
  const materialSuccessors = new Map<string, number>();
  for (const pair of pairs)
    if (pair.material)
      increment(materialSuccessors, pair.previousTopic.topicVersionId);

  const matched = input.candidateTopics.map((current) => {
    const candidates = pairs
      .filter((pair) => pair.candidateId === current.topicVersionId)
      .sort(
        (a, b) =>
          b.sharedCount - a.sharedCount ||
          a.previousTopic.topicVersionId.localeCompare(
            b.previousTopic.topicVersionId,
          ),
      );
    const predecessors = candidates.filter((pair) => pair.material);
    const merged = predecessors.length > 1;
    const split = predecessors.some(
      (pair) =>
        (materialSuccessors.get(pair.previousTopic.topicVersionId) ?? 0) > 1,
    );
    const best = candidates[0];
    // Reciprocal 80% support implies a unique best match in both directions.
    const continued =
      !merged &&
      !split &&
      best &&
      best.sharedCount >= minimumShared &&
      best.previousCoverage >= 0.8 &&
      best.candidateCoverage >= 0.8 &&
      best.commonAnchorCoverage >= 0.5 &&
      (best.centroidDistance === null || best.centroidDistance <= 0.15);
    let status = "new";
    if (continued) status = "continued";
    else if (merged && split) status = "ambiguous";
    else if (merged) status = "merge";
    else if (split) status = "split";
    return {
      ...current,
      topicId: continued ? best.previousTopic.topicId : current.topicId,
      metadata: {
        ...current.metadata,
        predecessorTopicIds: predecessors
          .map((pair) => pair.previousTopic.topicId)
          .sort(),
        continuity: {
          version: 2,
          status,
          sharedCount: best?.sharedCount ?? 0,
          previousCoverage: best?.previousCoverage ?? 0,
          candidateCoverage: best?.candidateCoverage ?? 0,
          commonAnchorCoverage: best?.commonAnchorCoverage ?? 0,
          centroidDistance: best?.centroidDistance ?? null,
          predecessorTopicVersionIds: predecessors
            .map((pair) => pair.previousTopic.topicVersionId)
            .sort(),
        },
      },
    };
  });
  return inheritDominantSuccessors(matched, pairs, minimumShared);
}

type ContinuityPair = {
  previousTopic: Pick<TopicDefinition, "topicVersionId" | "topicId">;
  candidateId: string;
  sharedCount: number;
  previousCoverage: number;
  candidateCoverage: number;
  commonAnchorCoverage: number;
  centroidDistance: number | null;
};

/**
 * A split or merge child keeps an old topic's identity when the pair holds a majority both ways (of the old
 * topic's common members and of the child's), each is the other's largest match, no other child already
 * continues it, and the anchor and centroid checks of a plain continuation hold. Refits re-cut boundaries;
 * without this, a topic that shed a small branch loses its ID and name.
 */
function inheritDominantSuccessors<
  T extends Pick<TopicDefinition, "topicVersionId" | "topicId" | "metadata">,
>(matched: T[], pairs: ContinuityPair[], minimumShared: number): T[] {
  const status = (topic: T) =>
    (topic.metadata.continuity as { status: string }).status;
  const taken = new Set(
    matched
      .filter((topic) => status(topic) === "continued")
      .map((topic) => topic.topicId),
  );
  const largest = (key: (pair: ContinuityPair) => string) => {
    const best = new Map<string, ContinuityPair[]>();
    for (const pair of pairs) {
      const ranked = [...(best.get(key(pair)) ?? []), pair].sort(
        (a, b) => b.sharedCount - a.sharedCount,
      );
      best.set(key(pair), ranked.slice(0, 2));
    }
    return best;
  };
  const bySuccessor = largest((pair) => pair.candidateId);
  const byPredecessor = largest((pair) => pair.previousTopic.topicVersionId);
  const inherited = new Map<string, ContinuityPair>();
  for (const [, [pair, runnerUp]] of byPredecessor) {
    const [source, secondSource] = bySuccessor.get(pair.candidateId)!;
    const child = matched.find(
      (topic) => topic.topicVersionId === pair.candidateId,
    );
    if (
      child &&
      ["split", "merge"].includes(status(child)) &&
      isDominantSuccessor(
        pair,
        runnerUp,
        source,
        secondSource,
        minimumShared,
      ) &&
      !taken.has(pair.previousTopic.topicId) &&
      !inherited.has(pair.candidateId)
    ) {
      inherited.set(pair.candidateId, pair);
      taken.add(pair.previousTopic.topicId);
    }
  }
  return matched.map((topic) => {
    const pair = inherited.get(topic.topicVersionId);
    if (!pair) return topic;
    const continuity = topic.metadata.continuity as Record<string, unknown>;
    return {
      ...topic,
      topicId: pair.previousTopic.topicId,
      metadata: {
        ...topic.metadata,
        continuity: {
          ...continuity,
          status: "continued",
          inheritedFrom: continuity.status,
        },
      },
    };
  });
}

/** The pair is each side's strict largest match, holds a majority both ways, and passes the continuation checks. */
function isDominantSuccessor(
  pair: ContinuityPair,
  runnerUp: ContinuityPair | undefined,
  source: ContinuityPair,
  secondSource: ContinuityPair | undefined,
  minimumShared: number,
) {
  return (
    source === pair &&
    (!runnerUp || pair.sharedCount > runnerUp.sharedCount) &&
    (!secondSource || pair.sharedCount > secondSource.sharedCount) &&
    pair.previousCoverage > 0.5 &&
    pair.candidateCoverage > 0.5 &&
    pair.sharedCount >= minimumShared &&
    pair.commonAnchorCoverage >= 0.5 &&
    (pair.centroidDistance === null || pair.centroidDistance <= 0.15)
  );
}

type ClaimPrototype = { id: string; centroid: number[]; radius: number };
const MAX_CLAIM_MISSES = 3;
/** A carried topic's consecutive fit misses and the largest share of rows it held. */
export type ClaimTopicState = { misses: number; peakShare: number };
/** Per-refit topic transition counts produced by the claim rule. */
export type ClaimCarryCounts = {
  /** Previous topics kept unchanged (same geometry). */
  carried: number;
  /** Novel fit topics added to the map. */
  added: number;
  /** Previous topics updated in place by a drifted fit topic. */
  driftSuccessors: number;
  /** Previous topics retired after repeated misses and halved share. */
  retired: number;
};
type Classification = ReturnType<typeof classifyTopic>;

/**
 * Claim rule for continued maps: previous topics continue unchanged, and each fit topic is
 * - added when it is novel (cosine similarity below 0.9 to every previous centroid) and at least half of its
 *   members are not claimed by a previous topic within that topic's tight radius (75th percentile of its
 *   members' distances);
 * - a new version of its nearest previous topic when it is not novel, at least half of its members fall outside
 *   every previous radius, and the fit no longer finds that topic elsewhere, so a topic that drifts keeps its traces;
 *   while the fit still finds the previous topic, such an outlying group is added as a topic of its own;
 * - dropped otherwise, as a re-cut of topics that already cover its members.
 * A previous topic is retired when its pattern ended: 3 consecutive fits missed it (fewer than 0.1% of the rows are
 * its members that the fit places in a topic at least 0.9 similar to it) and its share of the rows fell to half its
 * peak or less. A single fit can miss a stable pattern, and stray rows of neighbours can keep a topic's share up;
 * together the two signals separate an ended pattern from both.
 * Returns the candidates and each carried topic's state for the next refit, keyed by stable topic ID.
 */
export async function carryClaimedTopics(
  embeddings: TopicEmbedding[],
  fitTopics: readonly ClaimPrototype[],
  previousTopics: readonly TopicDefinition[],
  previousState: Record<string, ClaimTopicState>,
  newVersionId: (topicVersionId: string) => string,
) {
  const previous = previousTopics.map((topic) => ({
    id: topic.topicVersionId,
    centroid: topic.centroid,
    radius: topic.radius,
  }));
  const { claims, fitIds } = await classifyRows(embeddings, previous, [
    ...fitTopics,
  ]);
  const claimed = claimedRows(claims);
  const support = fitSupport(fitTopics, previous, fitIds, claims);
  const { added, successors } = reconcileFitTopics(
    fitTopics,
    previous,
    fitIds,
    claims,
    claimed,
    support,
  );
  const members = new Map<string, number>();
  for (const id of [...claims.map(({ topicId }) => topicId), ...fitIds])
    if (id !== null) members.set(id, (members.get(id) ?? 0) + 1);
  // No rows, as for a label that left the window: every topic counts a miss at share 0.
  const shareOf = (id: string) =>
    claims.length > 0 ? (members.get(id) ?? 0) / claims.length : 0;
  const state: Record<string, ClaimTopicState> = {};
  for (const { topicVersionId, topicId } of previousTopics) {
    const successor = successors.get(topicVersionId);
    const share = shareOf(successor?.id ?? topicVersionId);
    const before = previousState[topicId];
    const found =
      !!successor ||
      (claims.length > 0 && support(topicVersionId) >= 0.001 * claims.length);
    const next = {
      misses: found ? 0 : (before?.misses ?? 0) + 1,
      peakShare: Math.max(before?.peakShare ?? share, share),
    };
    if (next.misses < MAX_CLAIM_MISSES || share > next.peakShare / 2)
      state[topicId] = next;
  }
  // New topics start tracking at their own share, so a burst that ends at once can be retired.
  for (const { id } of added) state[id] = { misses: 0, peakShare: shareOf(id) };
  const retainedPrevious = previousTopics.filter(
    ({ topicId }) => topicId in state,
  );
  const candidates = [
    ...retainedPrevious.map((topic) =>
      continuePreviousTopic(
        topic,
        successors.get(topic.topicVersionId),
        newVersionId,
      ),
    ),
    ...added.map((topic) => ({
      topicVersionId: topic.id,
      topicId: topic.id,
      centroid: topic.centroid,
      radius: topic.radius,
      metadata: { continuity: { status: "new", rule: "claim" } },
    })),
  ];
  const counts: ClaimCarryCounts = {
    carried: retainedPrevious.length - successors.size,
    added: added.length,
    driftSuccessors: successors.size,
    retired: previousTopics.length - retainedPrevious.length,
  };
  return { candidates, state, counts };
}

/** Every row's previous topic (within its radius) and fit topic. */
async function classifyRows(
  embeddings: TopicEmbedding[],
  previous: ClaimPrototype[],
  fit: ClaimPrototype[],
) {
  const claims: Classification[] = [];
  const fitIds: (string | null)[] = [];
  const yieldIfNeeded = createEventLoopYielder();
  const classifyPrevious = createTopicClassifier(previous).classify;
  const classifyFit = createTopicClassifier(fit).classify;
  for (const embedding of embeddings) {
    claims.push(classifyPrevious(embedding));
    fitIds.push(classifyFit(embedding).topicId);
    const pause = yieldIfNeeded();
    if (pause) await pause;
  }
  return { claims, fitIds };
}

/** Rows within their previous topic's tight radius: the 75th percentile of its members' distances. */
function claimedRows(claims: Classification[]) {
  const memberDistances = new Map<string, number[]>();
  for (const { topicId, distance } of claims) {
    if (topicId === null) continue;
    const distances = memberDistances.get(topicId) ?? [];
    distances.push(distance!);
    memberDistances.set(topicId, distances);
  }
  const tight = new Map(
    [...memberDistances].map(([id, distances]) => [
      id,
      quantile(distances, 0.75),
    ]),
  );
  return claims.map(
    ({ topicId, distance }) =>
      topicId !== null && distance! <= tight.get(topicId)!,
  );
}

/** Splits fit topics into added topics and successors of drifted previous topics. */
function reconcileFitTopics(
  fitTopics: readonly ClaimPrototype[],
  previous: ClaimPrototype[],
  fitIds: (string | null)[],
  claims: Classification[],
  claimed: boolean[],
  support: (previousId: string, exceptFitId?: string) => number,
) {
  const added: ClaimPrototype[] = [];
  // The largest drifted fit topic succeeds its nearest previous topic; any other one is added.
  const successors = new Map<string, { topic: ClaimPrototype; size: number }>();
  for (const topic of fitTopics) {
    const members = fitIds.flatMap((id, index) =>
      id === topic.id ? [index] : [],
    );
    if (members.length === 0) continue;
    const share = (test: (index: number) => boolean) =>
      members.filter(test).length / members.length;
    const nearest = previous.reduce((best, old) =>
      cosineDistance(topic.centroid, old.centroid) <
      cosineDistance(topic.centroid, best.centroid)
        ? old
        : best,
    );
    if (1 - cosineDistance(topic.centroid, nearest.centroid) < 0.9) {
      if (share((index) => !claimed[index]) >= 0.5) added.push(topic);
      continue;
    }
    if (share((index) => claims[index].topicId === null) < 0.5) continue;
    // The fit still finds the previous topic elsewhere: this outlying group is a topic of its own.
    if (support(nearest.id, topic.id) >= 0.001 * claims.length) {
      added.push(topic);
      continue;
    }
    const current = successors.get(nearest.id);
    if (current && current.size >= members.length) {
      added.push(topic);
      continue;
    }
    if (current) added.push(current.topic);
    successors.set(nearest.id, { topic, size: members.length });
  }
  return {
    added,
    successors: new Map([...successors].map(([id, { topic }]) => [id, topic])),
  };
}

/**
 * How many rows the fit still finds of a previous topic: its members that the fit places in a topic at least 0.9
 * similar to it, optionally leaving out one fit topic.
 */
function fitSupport(
  fitTopics: readonly ClaimPrototype[],
  previous: ClaimPrototype[],
  fitIds: (string | null)[],
  claims: Classification[],
) {
  const fit = new Map(fitTopics.map((topic) => [topic.id, topic]));
  const centroids = new Map(
    previous.map((topic) => [topic.id, topic.centroid]),
  );
  const counts = new Map<string, Map<string, number>>();
  claims.forEach(({ topicId }, index) => {
    const fitTopic =
      fitIds[index] === null ? undefined : fit.get(fitIds[index]!);
    if (
      topicId === null ||
      !fitTopic ||
      1 - cosineDistance(fitTopic.centroid, centroids.get(topicId)!) < 0.9
    )
      return;
    const byFit = counts.get(topicId) ?? new Map<string, number>();
    byFit.set(fitTopic.id, (byFit.get(fitTopic.id) ?? 0) + 1);
    counts.set(topicId, byFit);
  });
  return (previousId: string, exceptFitId?: string) =>
    [...(counts.get(previousId) ?? [])].reduce(
      (sum, [fitId, count]) => (fitId === exceptFitId ? sum : sum + count),
      0,
    );
}

/** A previous topic as it continues: unchanged, a new version after a naming failure, or its drifted successor. */
function continuePreviousTopic(
  { topicVersionId, topicId, centroid, radius, metadata }: TopicDefinition,
  successor: ClaimPrototype | undefined,
  newVersionId: (topicVersionId: string) => string,
) {
  if (successor)
    return {
      topicVersionId: successor.id,
      topicId,
      centroid: successor.centroid,
      radius: successor.radius,
      metadata: {
        continuity: { status: "continued", rule: "claim" },
        // A merged leaf stays marked, so the merge judge never merges it again.
        ...(metadata.merge !== undefined && { merge: metadata.merge }),
      },
    };
  // A topic whose naming failed is named again, which needs a new version of the same topic.
  const { namingFailure, ...rest } = metadata;
  return {
    topicVersionId: namingFailure
      ? newVersionId(topicVersionId)
      : topicVersionId,
    topicId,
    centroid,
    radius,
    metadata: rest,
  };
}

function quantile(values: number[], q: number) {
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  return (
    sorted[lower] +
    (sorted[Math.ceil(position)] - sorted[lower]) * (position - lower)
  );
}

export type CollapsedFit = {
  rule: "few_topics" | "dominant_share";
  topics: number;
  largestShare: number;
};

/** Bump when the collapse rules change: maps judged by an older check refit fresh once before they are carried. */
export const COLLAPSE_CHECK_VERSION = 2;

/**
 * A fit that collapsed, by the rule that fired:
 * - few_topics: at least 500 summaries, at most 5 topics, the largest holding at least half of the clustered
 *   summaries. Seen in small fits, where excess of mass picks parents over real topics.
 * - dominant_share: one topic holds at least 75% of the clustered summaries at any topic count, from 500 summaries
 *   (100 in a label partition). Under the claim rule such a catch-all would be locked in: its sub-groups count as
 *   claimed, and the map has too many topics for the granularity rebase.
 * A collapsed map is not carried by the claim rule, so the next refit fits fresh.
 */
export function collapsedFit(
  labels: readonly number[],
  partition = false,
): CollapsedFit | null {
  const sizes = new Map<number, number>();
  for (const label of labels)
    if (label >= 0) sizes.set(label, (sizes.get(label) ?? 0) + 1);
  if (sizes.size === 0) return null;
  const clustered = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  const largestShare = Math.max(...sizes.values()) / clustered;
  const flagged = (rule: CollapsedFit["rule"]) => ({
    rule,
    topics: sizes.size,
    largestShare,
  });
  if (
    !partition &&
    labels.length >= 500 &&
    sizes.size <= 5 &&
    largestShare >= 0.5
  )
    return flagged("few_topics");
  if (labels.length >= (partition ? 100 : 500) && largestShare >= 0.75)
    return flagged("dominant_share");
  return null;
}

const CLAIM_REBASE_GROWTH_FACTOR = 2;
// A carried map well under the fresh fit's topics froze coarser than its data, e.g. a small map that collapsed.
const CLAIM_REBASE_TOPIC_RATIO = 0.6;
const CLAIM_REBASE_MIN_TOPIC_GAP = 3;

/** The fresh fit a carried map's granularity and numeric pipeline rest on. */
export type ClaimBase = {
  cohort: number;
  runId: string;
  numericVersion: string;
};

export type ClaimRebaseReason =
  | "cohort_growth"
  | "numeric_version_changed"
  | "missing_base"
  | "invalid_claim_base"
  | "granularity_lag"
  | "collapse_unchecked";

function readClaimBase(value: unknown): ClaimBase | null {
  if (!value || typeof value !== "object") return null;
  const { cohort, runId, numericVersion } = value as Record<string, unknown>;
  if (
    typeof cohort !== "number" ||
    !Number.isFinite(cohort) ||
    cohort <= 0 ||
    typeof runId !== "string" ||
    runId.length === 0 ||
    typeof numericVersion !== "string" ||
    numericVersion.length === 0
  )
    return null;
  return { cohort, runId, numericVersion };
}

/** Decides whether an eligible previous map keeps carrying or rebases to a fresh fit. */
export function evaluateClaimBase(input: {
  previousRunId: string;
  previousConfig: Record<string, unknown>;
  fittedRows: number;
  numericVersion: string;
  previousTopics: number;
  /** Null when the fresh fit used other cluster settings, so its topic count isn't comparable. */
  freshTopics: number | null;
}):
  | { carry: true; base: ClaimBase }
  | {
      carry: false;
      reason: ClaimRebaseReason;
      previousBase: ClaimBase | null;
    } {
  const {
    previousRunId,
    previousConfig,
    fittedRows,
    numericVersion,
    previousTopics,
    freshTopics,
  } = input;
  // A map judged by an older collapse check (e.g. a legacy catch-all) refits fresh once, so the current check sees it.
  if (previousConfig.collapseCheck !== COLLAPSE_CHECK_VERSION)
    return {
      carry: false,
      reason: "collapse_unchecked",
      previousBase: readClaimBase(previousConfig.claimBase),
    };
  let base: ClaimBase | null;
  if (previousConfig.claimBase === undefined) {
    // Carried maps saved before claimBase existed have an unknown base and rebase once.
    if (previousConfig.claimState != null)
      return { carry: false, reason: "missing_base", previousBase: null };
    const previousNumericVersion = previousConfig.numericVersion;
    base =
      typeof previousNumericVersion === "string" &&
      previousNumericVersion.length > 0 &&
      Number.isFinite(fittedRows) &&
      fittedRows > 0
        ? {
            cohort: fittedRows,
            runId: previousRunId,
            numericVersion: previousNumericVersion,
          }
        : null;
  } else {
    base = readClaimBase(previousConfig.claimBase);
  }
  if (!base)
    return { carry: false, reason: "invalid_claim_base", previousBase: null };
  if (base.numericVersion !== numericVersion)
    return {
      carry: false,
      reason: "numeric_version_changed",
      previousBase: base,
    };
  if (fittedRows >= CLAIM_REBASE_GROWTH_FACTOR * base.cohort)
    return { carry: false, reason: "cohort_growth", previousBase: base };
  if (
    freshTopics !== null &&
    previousTopics < CLAIM_REBASE_TOPIC_RATIO * freshTopics &&
    freshTopics - previousTopics >= CLAIM_REBASE_MIN_TOPIC_GAP
  )
    return { carry: false, reason: "granularity_lag", previousBase: base };
  return { carry: true, base };
}
