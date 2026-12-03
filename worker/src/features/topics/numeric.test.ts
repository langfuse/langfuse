import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import {
  runTopicClustering,
  topicClusterSettings,
  TopicsFitSignalError,
  TopicsFitTimeout,
} from "./numeric";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function numericalChild(output: (count: number) => string, stderr = "") {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn((): boolean => child.emit("close", null)),
  });
  child.stdin.on("data", (data: Buffer) => {
    const request = JSON.parse(data.toString()) as { embeddings: number[][] };
    child.stderr.write(stderr);
    child.stdout.write(output(request.embeddings.length));
    child.emit("close", 0);
  });
  vi.mocked(spawn).mockReturnValue(
    child as unknown as ReturnType<typeof spawn>,
  );
  return child;
}

it("reports oversized child output explicitly instead of accepting a partial cohort", async () => {
  const child = numericalChild((count) => " ".repeat(4097 + count * 256));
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
  const child = numericalChild(() => "");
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

it("returns step timings and child CPU time apart from error output", async () => {
  numericalChild(
    (count) =>
      JSON.stringify({
        status: "complete",
        labels: Array(count).fill(0),
        coordinates: Array(count).fill([0, 0]),
      }),
    "topics-step neighbor_graph 120\ntopics-step layout_10d 30\ntopics-cpu 155\n",
  );
  const result = await runTopicClustering(
    Array.from({ length: 100 }, () => [1, 0]),
    topicClusterSettings(false),
  );
  expect(result.profile).toMatchObject({
    steps: { neighbor_graph: 120, layout_10d: 30 },
    cpuMs: 155,
  });
  const failing = numericalChild(() => "");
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
  numericalChild(() =>
    JSON.stringify({ status: "complete", labels: [0], coordinates: [[0, 0]] }),
  );
  const vectors = Array.from({ length: 100 }, () => [1, 0]);
  await expect(
    runTopicClustering(vectors, topicClusterSettings(false)),
  ).rejects.toThrow("population mismatch");
});

it("does not start a child or deadline if the request cannot be serialized", async () => {
  vi.useFakeTimers();
  numericalChild(() => "");
  const vectors = Array.from({ length: 100 }, () => [1, 0]);
  vi.spyOn(JSON, "stringify").mockImplementationOnce(() => {
    throw new RangeError("Invalid string length");
  });
  await expect(
    runTopicClustering(vectors, topicClusterSettings(false)),
  ).rejects.toThrow("Invalid string length");
  expect(spawn).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("spawns detached, kills the child process group on abort, and tags signal exits", async () => {
  const child = Object.assign(
    numericalChild(() => ""),
    { pid: 4242 },
  );
  child.stdin.removeAllListeners("data");
  const killGroup = vi.spyOn(process, "kill").mockImplementation(() => true);
  const controller = new AbortController();
  const pending = runTopicClustering(
    Array.from({ length: 100 }, () => [1, 0]),
    topicClusterSettings(false),
    controller.signal,
  );

  expect(vi.mocked(spawn).mock.calls[0]?.[2]).toMatchObject({
    detached: true,
    env: { NODE_ENV: "production" },
  });

  const reason = new Error("shutdown abort");
  controller.abort(reason);
  await expect(pending).rejects.toBe(reason);
  expect(killGroup).toHaveBeenCalledWith(-4242, "SIGKILL");

  const killed = numericalChild(() => "");
  killed.stdin.removeAllListeners("data");
  killed.stdin.on("data", () => {
    killed.emit("close", null, "SIGTERM");
  });
  await expect(
    runTopicClustering(
      Array.from({ length: 100 }, () => [1, 0]),
      topicClusterSettings(false),
    ),
  ).rejects.toBeInstanceOf(TopicsFitSignalError);
});
