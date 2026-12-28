import { createHash } from "node:crypto";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import type { TopicSummary } from "@langfuse/shared/topics";

/** Stored vectors are BFloat16, so a fit keeps them as float32 without changing any value. */
export type TopicEmbedding = number[] | Float32Array;

/** A summary as stored (number[]) or as read for a fit (float32). */
export type FitSummary = Omit<TopicSummary, "embedding"> & {
  embedding: TopicEmbedding;
};

interface TopicPrototype {
  id: string;
  centroid: number[];
  radius: number;
}

export function topicHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function normalizeVector(vector: number[]): number[] {
  return normalizeInto(vector, []);
}

function normalizeInto<T extends number[] | Float64Array>(
  vector: TopicEmbedding,
  normalized: T,
): T {
  let finite = vector.length > 0;
  for (let index = 0; finite && index < vector.length; index++)
    finite = Number.isFinite(vector[index]);
  if (!finite) throw new Error("Invalid topic embedding");
  const norm = Math.hypot(...vector);
  if (norm < 1e-12) throw new Error("Topic embedding has zero norm");
  if (Array.isArray(normalized)) normalized.length = vector.length;
  for (let index = 0; index < vector.length; index++)
    normalized[index] = vector[index] / norm;
  return normalized;
}

/** Keep vector work in bounded batches so queue lock timers can run. */
function bulkCheckpoint(every = 128) {
  let work = 0;
  return () => (++work % every === 0 ? yieldToEventLoop() : undefined);
}

function cosineDistance(a: number[], b: number[]): number {
  if (a.length !== b.length)
    throw new Error("Topic embedding dimensions differ");
  return Math.max(
    0,
    Math.min(2, 1 - a.reduce((sum, value, i) => sum + value * b[i], 0)),
  );
}

function quantile(values: number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  return (
    sorted[lower] +
    (sorted[Math.ceil(position)] - sorted[lower]) * (position - lower)
  );
}

/** Derives portable prototypes from density-clustering seeds in original space. */
export async function buildTopicPrototypes(
  summaries: { embedding: TopicEmbedding }[],
  labels: number[],
): Promise<TopicPrototype[]> {
  if (labels.length !== summaries.length)
    throw new Error("Clustering result length mismatch");
  const checkpoint = bulkCheckpoint();
  const vector: number[] = [];
  const otherVector: number[] = [];
  const populations = new Map<number, { indices: number[]; sum: number[] }>();
  for (let index = 0; index < summaries.length; index++) {
    normalizeInto(summaries[index].embedding, vector);
    const label = labels[index];
    if (label >= 0) {
      let population = populations.get(label);
      if (!population) {
        population = { indices: [], sum: vector.map(() => 0) };
        populations.set(label, population);
      }
      if (population.sum.length !== vector.length)
        throw new Error("Topic embedding dimensions differ");
      population.indices.push(index);
      for (let dimension = 0; dimension < vector.length; dimension++)
        population.sum[dimension] += vector[dimension];
    }
    const pause = checkpoint();
    if (pause) await pause;
  }
  const groups = [];
  for (const [label, { indices, sum }] of [...populations].sort(
    ([left], [right]) => left - right,
  )) {
    groups.push({
      label,
      indices,
      sum,
      centroid: normalizeVector(sum.map((value) => value / indices.length)),
    });
    const pause = checkpoint();
    if (pause) await pause;
  }
  const prototypes: TopicPrototype[] = [];
  for (const group of groups) {
    const positives: number[] = [];
    for (const index of group.indices) {
      const otherCount = group.indices.length - 1;
      if (!otherCount) {
        positives.push(0);
        continue;
      }
      normalizeInto(summaries[index].embedding, vector);
      let mean = group.sum.map(
        (value, dimension) => (value - vector[dimension]) / otherCount,
      );
      // Re-sum nearly cancelling vectors to avoid amplifying subtraction error.
      if (Math.hypot(...mean) < 1e-6) {
        mean = group.sum.map(() => 0);
        for (const other of group.indices) {
          if (other === index) continue;
          normalizeInto(summaries[other].embedding, otherVector);
          for (let dimension = 0; dimension < mean.length; dimension++)
            mean[dimension] += otherVector[dimension];
          const pause = checkpoint();
          if (pause) await pause;
        }
        mean = mean.map((value) => value / otherCount);
      }
      positives.push(cosineDistance(vector, normalizeVector(mean)));
      const pause = checkpoint();
      if (pause) await pause;
    }
    // Own members only: clipping by the nearest topic's members left 20 to 67 points of coverage unassigned.
    prototypes.push({
      id: `cluster_${group.label}`,
      centroid: group.centroid,
      radius: quantile(positives, 0.95),
    });
  }
  return prototypes;
}

/**
 * Classifies many vectors against the same prototypes; `distances` holds the last vector's distance
 * to each. Four prototypes share a pass over the vector, each with its own sum in the original
 * order, so distances are the same doubles as one dot product each.
 */
export function createTopicClassifier(prototypes: readonly TopicPrototype[]) {
  const dimensions = prototypes[0]?.centroid.length ?? 0;
  const centroids = new Float64Array(prototypes.length * dimensions);
  prototypes.forEach((prototype, index) => {
    if (prototype.centroid.length !== dimensions)
      throw new Error("Topic embedding dimensions differ");
    centroids.set(prototype.centroid, index * dimensions);
  });
  const vector = new Float64Array(dimensions);
  const distances = new Float64Array(prototypes.length);
  const distance = (dot: number) => Math.max(0, Math.min(2, 1 - dot));
  const classify = (embedding: TopicEmbedding) => {
    if (prototypes.length > 0 && embedding.length !== dimensions)
      throw new Error("Topic embedding dimensions differ");
    normalizeInto(embedding, vector);
    let index = 0;
    for (; index + 4 <= prototypes.length; index += 4) {
      const a = index * dimensions;
      const b = a + dimensions;
      const c = b + dimensions;
      const d = c + dimensions;
      let sumA = 0;
      let sumB = 0;
      let sumC = 0;
      let sumD = 0;
      for (let dimension = 0; dimension < dimensions; dimension++) {
        const value = vector[dimension];
        sumA += value * centroids[a + dimension];
        sumB += value * centroids[b + dimension];
        sumC += value * centroids[c + dimension];
        sumD += value * centroids[d + dimension];
      }
      distances[index] = distance(sumA);
      distances[index + 1] = distance(sumB);
      distances[index + 2] = distance(sumC);
      distances[index + 3] = distance(sumD);
    }
    for (; index < prototypes.length; index++) {
      const offset = index * dimensions;
      let sum = 0;
      for (let dimension = 0; dimension < dimensions; dimension++)
        sum += vector[dimension] * centroids[offset + dimension];
      distances[index] = distance(sum);
    }
    return nearestTopic(prototypes, (_, at) => distances[at]);
  };
  return { classify, distances };
}

export function classifyTopic(
  embedding: TopicEmbedding,
  prototypes: readonly TopicPrototype[],
) {
  return createTopicClassifier(prototypes).classify(embedding);
}

function nearestTopic(
  prototypes: readonly TopicPrototype[],
  distanceAt: (prototype: TopicPrototype, index: number) => number,
) {
  let nearest: TopicPrototype | undefined;
  let nearestDistance = Infinity;
  let runnerUp: TopicPrototype | undefined;
  let runnerUpDistance = Infinity;
  for (let index = 0; index < prototypes.length; index++) {
    const prototype = prototypes[index];
    const distance = distanceAt(prototype, index);
    if (
      !nearest ||
      (distance - nearestDistance || prototype.id.localeCompare(nearest.id)) < 0
    ) {
      runnerUp = nearest;
      runnerUpDistance = nearestDistance;
      nearest = prototype;
      nearestDistance = distance;
    } else if (
      !runnerUp ||
      (distance - runnerUpDistance || prototype.id.localeCompare(runnerUp.id)) <
        0
    ) {
      runnerUp = prototype;
      runnerUpDistance = distance;
    }
  }
  // Normalization and centroid averaging can differ by floating-point roundoff.
  const accepted = nearest && nearestDistance <= nearest.radius + 1e-12;
  return {
    topicId: nearest && accepted ? nearest.id : null,
    distance: nearest ? nearestDistance : null,
    runnerUpDistance: runnerUp ? runnerUpDistance : null,
  };
}

/** Removing competitors cannot displace a retained prototype's accepted members. */
export async function retainPopulatedTopics<T extends TopicPrototype>(
  summaries: { embedding: TopicEmbedding }[],
  prototypes: T[],
): Promise<T[]> {
  // A row is one pass over every prototype.
  const checkpoint = bulkCheckpoint(16);
  const { classify } = createTopicClassifier(prototypes);
  const active = new Set<string | null>();
  for (const summary of summaries) {
    active.add(classify(summary.embedding).topicId);
    const pause = checkpoint();
    if (pause) await pause;
  }
  return prototypes.filter((prototype) => active.has(prototype.id));
}

/** Names only populations produced by the same classifier used for new traces. */
export async function buildNamingEvidence(
  summaries: FitSummary[],
  prototypes: TopicPrototype[],
) {
  // A row is one pass over every prototype.
  const checkpoint = bulkCheckpoint(16);
  const { classify, distances } = createTopicClassifier(prototypes);
  type Example = { summary: FitSummary; distance: number };
  const populations = prototypes.map(({ id }) => ({
    id,
    members: [] as FitSummary[],
    contrasts: [] as Example[],
  }));
  for (const summary of summaries) {
    const result = classify(summary.embedding);
    for (let index = 0; index < populations.length; index++) {
      const population = populations[index];
      const distance = distances[index];
      if (population.id === result.topicId) population.members.push(summary);
      else {
        const contrasts = population.contrasts;
        const before = contrasts.findIndex((item) => distance < item.distance);
        const position = before === -1 ? contrasts.length : before;
        if (position < 3) {
          contrasts.splice(position, 0, { summary, distance });
          if (contrasts.length > 3) contrasts.pop();
        }
      }
    }
    const pause = checkpoint();
    if (pause) await pause;
  }
  const evidence = [];
  for (const population of populations) {
    evidence.push({
      id: population.id,
      count: population.members.length,
      members: population.members,
      contrasts: population.contrasts.map((item) => item.summary),
    });
    const pause = checkpoint();
    if (pause) await pause;
  }
  return evidence;
}
