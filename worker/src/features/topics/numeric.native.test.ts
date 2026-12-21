import { expect, it } from "vitest";
import type { TopicSummary } from "@langfuse/shared/topics";
import {
  buildNamingEvidence,
  buildTopicPrototypes,
  classifyTopic,
} from "./classifier";
import { runTopicClustering, topicClusterSettings } from "./numeric";

it("fits every member through the native child and builds usable serving prototypes", async () => {
  let seed = 42;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const embeddings = Array.from({ length: 1002 }, (_, index) =>
    Array.from(
      { length: 16 },
      (_, dimension) =>
        (dimension === Math.floor(index / 501) ? 1 : 0) +
        (random() - 0.5) * 0.05,
    ),
  );
  const result = await runTopicClustering(
    embeddings,
    topicClusterSettings(false),
  );
  expect(result.status).toBe("complete");
  expect(Object.keys(result.profile.steps).sort()).toEqual([
    "hdbscan",
    "layout_10d",
    "layout_2d",
    "neighbor_graph",
  ]);
  const groups = new Set(result.labels.filter((label) => label >= 0));
  expect(groups.size).toBe(2);
  for (const start of [0, 501]) {
    const labels = result.labels.slice(start, start + 501);
    expect(
      labels.filter((label) => label === labels[0]).length,
    ).toBeGreaterThan(490);
  }
  expect(result.labels[0]).not.toBe(result.labels[501]);

  const summaries = embeddings.map((embedding, index) => ({
    projectId: "project",
    facetId: "facet",
    facetVersion: 1,
    traceId: String(index),
    sessionId: null,
    summary: `Example ${index}`,
    embedding,
  })) as TopicSummary[];
  const labels = [...result.labels];
  labels[0] = -1;
  const prototypes = await buildTopicPrototypes(summaries, labels);
  const persisted = JSON.parse(JSON.stringify(prototypes)) as typeof prototypes;
  const evidence = await buildNamingEvidence(summaries, prototypes);
  expect(evidence).toHaveLength(2);
  for (const group of evidence) {
    expect(group.count).toBeGreaterThan(450);
    expect(group.members).toHaveLength(group.count);
    for (const member of group.members)
      expect(classifyTopic(member.embedding, persisted).topicId).toBe(group.id);
    for (const contrast of group.contrasts)
      expect(classifyTopic(contrast.embedding, persisted).topicId).not.toBe(
        group.id,
      );
  }
  expect(classifyTopic(embeddings[0], persisted).topicId).not.toBeNull();
  expect(
    classifyTopic([0, 0, 1, ...Array(13).fill(0)], persisted).topicId,
  ).toBeNull();
  const assignments = [0, 1].map(
    (dimension) =>
      classifyTopic(
        Array.from({ length: 16 }, (_, index) => (index === dimension ? 1 : 0)),
        persisted,
      ).topicId,
  );
  expect(assignments.every((id) => id !== null)).toBe(true);
  expect(new Set(assignments).size).toBe(2);
}, 30_000);

it("preserves insufficient-data and proportional-input outcomes through the worker adapter", async () => {
  expect(
    await runTopicClustering([[1, 0]], topicClusterSettings(false)),
  ).toMatchObject({
    status: "insufficient_data",
    labels: [],
    coordinates: [],
  });
  expect(
    await runTopicClustering(
      Array.from({ length: 31 }, (_, index) => [index + 1, 0]),
      topicClusterSettings(false, 31),
    ),
  ).toMatchObject({
    status: "no_topics",
    labels: Array(31).fill(-1),
    coordinates: Array(31).fill([0, 0]),
  });
});

it("surfaces invalid vectors from the native child without crashing the worker", async () => {
  await expect(
    runTopicClustering(
      Array.from({ length: 10 }, () => [0, 0]),
      topicClusterSettings(true),
    ),
  ).rejects.toThrow("nonzero embedding");
});

it("continues a previous layout: kept rows stay in place and new rows join their own group", async () => {
  let seed = 7;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  // Three groups; each refit drops a group's oldest 60 rows and adds 60 new ones, like a moving window.
  const group = (row: number) => Math.floor(row / 300);
  const embeddings = Array.from({ length: 900 }, (_, row) =>
    Array.from(
      { length: 16 },
      (_, dimension) =>
        (dimension === group(row) ? 1 : 0) + (random() - 0.5) * 0.3,
    ),
  );
  const window = (offset: number) =>
    Array.from({ length: 900 }, (_, row) => row).filter(
      (row) => row % 300 >= offset && row % 300 < offset + 240,
    );
  const before = window(0);
  const first = await runTopicClustering(
    before.map((row) => embeddings[row]),
    topicClusterSettings(false),
  );
  const position = new Map(
    before.map((row, at) => [row, first.coordinates[at]]),
  );

  const after = window(60);
  const second = await runTopicClustering(
    after.map((row) => embeddings[row]),
    topicClusterSettings(false),
    after.map((row) => position.get(row) ?? null),
  );

  const xs = first.coordinates.map(([x]) => x);
  const ys = first.coordinates.map(([, y]) => y);
  const extent = Math.hypot(
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys) - Math.min(...ys),
  );
  const moved = after
    .flatMap((row, at) => {
      const previous = position.get(row);
      const [x, y] = second.coordinates[at];
      return previous ? [Math.hypot(x - previous[0], y - previous[1])] : [];
    })
    .sort((a, b) => a - b);
  expect(moved).toHaveLength(540);
  expect(moved[Math.floor(moved.length / 2)]).toBeLessThan(0.05 * extent);

  // Each new row lands nearer its own group's kept rows than any other group's.
  const centres = [0, 1, 2].map((g) => {
    const kept = after
      .map((row, at) => [row, at])
      .filter(([row]) => group(row) === g && position.has(row));
    return [0, 1].map(
      (axis) =>
        kept.reduce((sum, [, at]) => sum + second.coordinates[at][axis], 0) /
        kept.length,
    );
  });
  after.forEach((row, at) => {
    if (position.has(row)) return;
    const [x, y] = second.coordinates[at];
    const nearest = centres
      .map(([cx, cy], g) => [Math.hypot(x - cx, y - cy), g])
      .sort((a, b) => a[0] - b[0])[0][1];
    expect(nearest).toBe(group(row));
  });
}, 30_000);
