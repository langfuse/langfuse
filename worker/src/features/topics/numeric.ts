import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import type { TopicClusteringSettings } from "@langfuse/native";
import { z } from "zod";
import { env } from "../../env";

const numericResultSchema = z.object({
  status: z.enum(["complete", "insufficient_data", "no_topics"]),
  labels: z.array(z.number().int().min(-1)),
  coordinates: z.array(z.tuple([z.number(), z.number()])),
});
type NumericResult = z.infer<typeof numericResultSchema>;

/** Where a fit spent its time: native step durations, wall time, and CPU time the child got. */
export type TopicFitProfile = {
  steps: Record<string, number>;
  wallMs: number;
  cpuMs: number | null;
  cpuModel: string | null;
  cores: number;
};

const FIT_DEADLINE_MS = 450_000;

export class TopicsFitTimeout extends Error {
  constructor(readonly profile: TopicFitProfile) {
    super(`Topics numerical fit exceeded ${FIT_DEADLINE_MS / 1000} seconds`);
  }
}

// Linux only; the clock tick is USER_HZ, 100 on every supported platform.
function childCpuMs(pid: number | undefined): number | null {
  try {
    const fields = readFileSync(`/proc/${pid}/stat`, "utf8")
      .split(") ")[1]
      .split(" ");
    return (Number(fields[11]) + Number(fields[12])) * 10;
  } catch {
    return null;
  }
}

export const TOPICS_NUMERIC_VERSION =
  "5-holomap-0.3.1-f32-knn-hdbscan-rs-0.6.1-stacked";

export const topicClusterSettings = (
  exploratory: boolean,
  minimumCount = exploratory ? 10 : 100,
): TopicClusteringSettings => ({
  minimumCount,
  minClusterSize: exploratory ? 3 : 15,
  minSamples: exploratory ? 2 : 5,
});

// Only this small bootstrap runs in the child. The addon ships with the worker;
// no source-file path, development loader, or inherited credentials are needed.
const numericChildProgram = `
const { clusterTopicEmbeddings } = require(process.argv[1]);
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  try {
    const { embeddings, ...settings } = JSON.parse(input);
    input = "";
    const result = clusterTopicEmbeddings(embeddings, settings);
    const cpu = process.cpuUsage();
    process.stderr.write("topics-cpu " + Math.round((cpu.user + cpu.system) / 1000) + "\\n");
    process.stdout.write(JSON.stringify(result));
  } catch (error) {
    process.stderr.write(error instanceof Error ? error.message : "Numerical fit failed");
    process.exitCode = 1;
  }
});
`;

export async function runTopicClustering(
  embeddings: number[][],
  settings: TopicClusteringSettings,
): Promise<NumericResult & { profile: TopicFitProfile }> {
  // A fit on two threads would take CPU from ingestion where this worker also ingests.
  const parallelLayouts = [
    env.QUEUE_CONSUMER_INGESTION_QUEUE_IS_ENABLED,
    env.QUEUE_CONSUMER_INGESTION_SECONDARY_QUEUE_IS_ENABLED,
    env.QUEUE_CONSUMER_OTEL_INGESTION_QUEUE_IS_ENABLED,
    env.QUEUE_CONSUMER_OTEL_INGESTION_SECONDARY_QUEUE_IS_ENABLED,
  ].every((enabled) => enabled === "false");
  const payload = JSON.stringify({ embeddings, ...settings, parallelLayouts });
  return await new Promise((resolveResult, reject) => {
    const child = spawn(
      process.execPath,
      ["-e", numericChildProgram, require.resolve("@langfuse/native")],
      {
        env: { NODE_ENV: "production" },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    let output = "";
    let errorOutput = "";
    let pendingStderr = "";
    const startedAt = performance.now();
    const profile: TopicFitProfile = {
      steps: {},
      wallMs: 0,
      cpuMs: null,
      cpuModel: cpus()[0]?.model ?? null,
      cores: cpus().length,
    };
    // Each member produces one label and two finite JSON numbers. Allow ample
    // per-member space without imposing a second, implicit cohort-size limit.
    const maximumOutputLength = 4096 + embeddings.length * 256;
    let outputExceeded = false;
    const timeout = setTimeout(() => {
      profile.wallMs = performance.now() - startedAt;
      profile.cpuMs = childCpuMs(child.pid);
      reject(new TopicsFitTimeout(profile));
      child.kill("SIGKILL");
    }, FIT_DEADLINE_MS);
    child.stdout.on("data", (data: Buffer) => {
      if (outputExceeded) return;
      output += data.toString();
      if (output.length > maximumOutputLength) {
        outputExceeded = true;
        child.kill("SIGKILL");
      }
    });
    child.stderr.on("data", (data: Buffer) => {
      const lines = (pendingStderr + data.toString()).split("\n");
      pendingStderr = lines.pop() ?? "";
      for (const line of lines) {
        const [kind, first, second] = line.split(" ");
        if (kind === "topics-step") profile.steps[first] = Number(second);
        else if (kind === "topics-cpu") profile.cpuMs = Number(first);
        else errorOutput = `${errorOutput}${line}\n`.slice(-4000);
      }
    });
    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timeout);
      errorOutput = `${errorOutput}${pendingStderr}`.slice(-4000);
      profile.wallMs = performance.now() - startedAt;
      if (outputExceeded) {
        reject(new Error("Topics numerical fit returned oversized output"));
        return;
      }
      if (code !== 0) {
        // A kill (e.g. out of memory) leaves no stderr; the signal names it.
        reject(
          new Error(
            `Topics numerical fit failed (exit code ${code}, signal ${signal}): ${errorOutput}`,
          ),
        );
        return;
      }
      try {
        const result = numericResultSchema.parse(JSON.parse(output));
        if (
          result.status !== "insufficient_data" &&
          (result.labels.length !== embeddings.length ||
            result.coordinates.length !== embeddings.length)
        )
          throw new Error("Numeric result population mismatch");
        resolveResult({ ...result, profile });
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.on("error", () => {
      /* Process errors are reported by close/error. */
    });
    child.stdin.end(payload);
  });
}
