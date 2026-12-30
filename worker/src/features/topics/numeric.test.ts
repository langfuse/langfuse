import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import {
  packDisjointLabelIslands,
  partitionClusterSettings,
  runTopicClustering,
  topicClusterSettings,
  TopicsFitTimeout,
} from "./numeric";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

/** The child's binary result: status index, int32 labels, float32 x, y pairs. */
function binaryResult(status: number, labels: number[], coordinates: number[]) {
  const bytes = Buffer.alloc(4 + (labels.length + coordinates.length) * 4);
  bytes.writeInt32LE(status);
  labels.forEach((label, index) => bytes.writeInt32LE(label, 4 + index * 4));
  coordinates.forEach((value, index) =>
    bytes.writeFloatLE(value, 4 + (labels.length + index) * 4),
  );
  return bytes;
}

function numericalChild(output: (count: number) => Buffer, stderr = "") {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn((): boolean => child.emit("close", null)),
  });
  child.stdin.on("data", (data: Buffer) => {
    child.stderr.write(stderr);
    // Every test sends two-dimensional float32 rows.
    child.stdout.write(output(data.length / 8));
    child.emit("close", 0);
  });
  vi.mocked(spawn).mockReturnValue(
    child as unknown as ReturnType<typeof spawn>,
  );
  return child;
}

it("reports oversized child output explicitly instead of accepting a partial cohort", async () => {
  const child = numericalChild((count) => Buffer.alloc(5 + count * 12));
  await expect(
    runTopicClustering(
      Array.from({ length: 100 }, () => [1, 0]),
      topicClusterSettings(false),
    ),
  ).rejects.toThrow("oversized output");
  expect(child.kill).toHaveBeenCalledWith("SIGKILL");
});

it("kills a stalled fit and reports the deadline with the steps it finished", async () => {
  vi.useFakeTimers();
  const child = numericalChild(() => Buffer.alloc(0));
  child.stdin.removeAllListeners("data");
  child.stderr.write("topics-step neighbor_graph 412000\n");
  const pending = runTopicClustering(
    Array.from({ length: 100 }, () => [1, 0]),
    topicClusterSettings(false),
  );
  expect(vi.mocked(spawn).mock.calls[0][2]?.env).toEqual({
    NODE_ENV: "production",
  });
  const rejection = pending.catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(450_000);
  const error = await rejection;
  expect(error).toBeInstanceOf(TopicsFitTimeout);
  expect(error).toMatchObject({
    message: "Topics numerical fit exceeded 450 seconds",
    profile: { steps: { neighbor_graph: 412000 } },
  });
  expect(child.kill).toHaveBeenCalledWith("SIGKILL");
});

it("decodes the binary result with step timings and child CPU time apart from error output", async () => {
  numericalChild(
    (count) =>
      binaryResult(
        0,
        Array.from({ length: count }, (_, index) => (index % 3) - 1),
        Array.from({ length: count * 2 }, (_, index) => index / 4),
      ),
    "topics-step neighbor_graph 120\ntopics-step layout_10d 30\ntopics-cpu 155\n",
  );
  const result = await runTopicClustering(
    Array.from({ length: 100 }, () => [1, 0]),
    topicClusterSettings(false),
  );
  expect(result.status).toBe("complete");
  expect(result.labels.slice(0, 4)).toEqual([-1, 0, 1, -1]);
  expect(result.coordinates.slice(0, 2)).toEqual([
    [0, 0.25],
    [0.5, 0.75],
  ]);
  expect(result.profile).toMatchObject({
    steps: { neighbor_graph: 120, layout_10d: 30 },
    cpuMs: 155,
  });
  const failing = numericalChild(() => Buffer.alloc(0));
  failing.stdin.removeAllListeners("data");
  failing.stdin.on("data", () => {
    failing.stderr.write("topics-step neighbor_graph 120\nboom\n");
    failing.emit("close", 1);
  });
  const rejection = await runTopicClustering(
    Array.from({ length: 100 }, () => [1, 0]),
    topicClusterSettings(false),
  ).catch((error: unknown) => error as Error);
  expect(rejection.message).toContain("boom");
  expect(rejection.message).not.toContain("topics-step");
});

it("rejects truncated populations", async () => {
  numericalChild(() => binaryResult(0, [0], [0, 0]));
  const vectors = Array.from({ length: 100 }, () => [1, 0]);
  await expect(
    runTopicClustering(vectors, topicClusterSettings(false)),
  ).rejects.toThrow("population mismatch");
});

it("does not start a child or deadline for rows of unequal dimensions", async () => {
  vi.useFakeTimers();
  numericalChild(() => Buffer.alloc(0));
  const vectors = [...Array.from({ length: 99 }, () => [1, 0]), [1]];
  await expect(
    runTopicClustering(vectors, topicClusterSettings(false)),
  ).rejects.toThrow("equal dimensions");
  expect(spawn).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("adapts partition clustering thresholds for minority label cohorts", () => {
  const small = partitionClusterSettings(20, false);
  const large = partitionClusterSettings(200, false);
  expect(small.minClusterSize).toBeLessThan(large.minClusterSize);
  expect(small.minClusterSize).toBeGreaterThanOrEqual(2);
  expect(small.minSamples).toBeLessThanOrEqual(small.minClusterSize);
});

it("packs per-label 2D coordinates into deterministic disjoint islands", () => {
  const partitions: { label: string; coordinates: [number, number][] }[] = [
    {
      label: "Negative",
      coordinates: [
        [-2, -1],
        [3, 4],
        [0, 1],
      ],
    },
    {
      label: "Neutral",
      coordinates: [
        [-10, 5],
        [10, -5],
      ],
    },
    {
      label: "Positive",
      coordinates: [[0, 0]],
    },
    {
      label: "Mixed",
      coordinates: [
        [1, 1],
        [2, 2],
      ],
    },
  ];
  const first = packDisjointLabelIslands(partitions);
  const second = packDisjointLabelIslands(partitions);
  expect(first).toEqual(second);

  const boxes = partitions.map(({ label }) => {
    const pts = first.get(label)!;
    const xs = pts.map(([x]) => x);
    const ys = pts.map(([, y]) => y);
    return {
      label,
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minY: Math.min(...ys),
      maxY: Math.max(...ys),
    };
  });
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const separated =
        a.maxX < b.minX ||
        b.maxX < a.minX ||
        a.maxY < b.minY ||
        b.maxY < a.minY;
      expect(separated).toBe(true);
    }
  }
});
