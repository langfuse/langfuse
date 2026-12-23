import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import type { TopicClusteringSettings } from "@langfuse/native";
import { env } from "../../env";

// The child writes the status as its index here, then int32 labels and float32 x, y pairs.
const STATUSES = ["complete", "insufficient_data", "no_topics"] as const;
type NumericResult = {
  status: (typeof STATUSES)[number];
  labels: number[];
  coordinates: [number, number][];
};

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

/** The fit process was ended by a signal, as on a deploy or by the out-of-memory killer. */
export class TopicsFitKilled extends Error {}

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
  "7-holomap-0.3.1-f32-knn-hdbscan-rs-0.6.1-stacked-minsize";

/** The smallest topic a fit forms: 0.1% of its rows above 15,000 rows, so larger fits do not re-cut more topics. */
const minimumTopicSize = (rows: number) =>
  Math.max(15, Math.round(0.001 * rows));

export const topicClusterSettings = (
  exploratory: boolean,
  minimumCount = exploratory ? 10 : 100,
  rows = 0,
): TopicClusteringSettings => ({
  minimumCount,
  minClusterSize: exploratory ? 3 : minimumTopicSize(rows),
  minSamples: exploratory ? 2 : 5,
});

// Only this small bootstrap runs in the child. The addon ships with the worker;
// no source-file path, development loader, or inherited credentials are needed.
// Embeddings arrive on stdin as float32 rows, so no JSON copy of the matrix exists on either side.
const numericChildProgram = `
const { clusterTopicEmbeddings } = require(process.argv[1]);
const { dimensions, values, previousLayoutValues, ...settings } = JSON.parse(process.argv[2]);
// The previous 2D layout, when given, follows the embeddings on stdin.
const all = new Float32Array(values + (previousLayoutValues ?? 0));
const embeddings = all.subarray(0, values);
if (previousLayoutValues) settings.previousLayout = all.subarray(values);
const input = new Uint8Array(all.buffer);
let received = 0;
process.stdin.on("data", (chunk) => {
  if (received + chunk.length <= input.length) input.set(chunk, received);
  received += chunk.length;
});
process.stdin.on("end", () => {
  try {
    if (received !== input.length) throw new Error("Truncated embedding input");
    const result = clusterTopicEmbeddings(embeddings, dimensions, settings);
    const cpu = process.cpuUsage();
    process.stderr.write("topics-cpu " + Math.round((cpu.user + cpu.system) / 1000) + "\\n");
    const status = Buffer.alloc(4);
    status.writeInt32LE(${JSON.stringify(STATUSES)}.indexOf(result.status));
    process.stdout.write(status);
    process.stdout.write(new Uint8Array(result.labels.buffer, result.labels.byteOffset, result.labels.byteLength));
    process.stdout.write(new Uint8Array(result.coordinates.buffer, result.coordinates.byteOffset, result.coordinates.byteLength));
  } catch (error) {
    process.stderr.write(error instanceof Error ? error.message : "Numerical fit failed");
    process.exitCode = 1;
  }
});
`;

function packEmbeddings(embeddings: (number[] | Float32Array)[]) {
  const dimensions = embeddings[0]?.length ?? 0;
  if (embeddings.some((row) => row.length !== dimensions || dimensions === 0))
    throw new Error("Expected an embedding matrix with equal dimensions");
  // Stored embeddings are BFloat16, so float32 carries them exactly.
  const values = new Float32Array(embeddings.length * dimensions);
  embeddings.forEach((row, index) => values.set(row, index * dimensions));
  return { dimensions, values };
}

/** Reads the child's status index, int32 labels, then float32 x, y pairs. */
function decodeNumericResult(bytes: Buffer, count: number): NumericResult {
  const status = bytes.length >= 4 ? STATUSES[bytes.readInt32LE(0)] : null;
  const members = status === "insufficient_data" ? 0 : count;
  if (!status || bytes.length !== 4 + members * 12)
    throw new Error("Numeric result population mismatch");
  const labels: number[] = [];
  const coordinates: [number, number][] = [];
  for (let index = 0; index < members; index++) {
    labels.push(bytes.readInt32LE(4 + index * 4));
    const offset = 4 + members * 4 + index * 8;
    coordinates.push([
      bytes.readFloatLE(offset),
      bytes.readFloatLE(offset + 4),
    ]);
  }
  return { status, labels, coordinates };
}

export async function runTopicClustering(
  embeddings: (number[] | Float32Array)[],
  settings: Omit<TopicClusteringSettings, "previousLayout">,
  /** The previous map's position per row; null for rows new to this fit. */
  previousLayout?: readonly ([number, number] | null)[],
): Promise<NumericResult & { profile: TopicFitProfile }> {
  const packed = packEmbeddings(embeddings);
  const { dimensions } = packed;
  let values = packed.values;
  const previousLayoutValues = previousLayout ? embeddings.length * 2 : 0;
  if (previousLayout) {
    if (previousLayout.length !== embeddings.length)
      throw new Error("Expected one previous position per embedding");
    values = new Float32Array(packed.values.length + previousLayoutValues);
    values.set(packed.values);
    previousLayout.forEach((point, index) =>
      values.set(point ?? [NaN, NaN], packed.values.length + index * 2),
    );
  }
  // A fit on two threads would take CPU from ingestion where this worker also ingests.
  const parallelLayouts = [
    env.QUEUE_CONSUMER_INGESTION_QUEUE_IS_ENABLED,
    env.QUEUE_CONSUMER_INGESTION_SECONDARY_QUEUE_IS_ENABLED,
    env.QUEUE_CONSUMER_OTEL_INGESTION_QUEUE_IS_ENABLED,
    env.QUEUE_CONSUMER_OTEL_INGESTION_SECONDARY_QUEUE_IS_ENABLED,
  ].every((enabled) => enabled === "false");
  return await new Promise((resolveResult, reject) => {
    const child = spawn(
      process.execPath,
      [
        "-e",
        numericChildProgram,
        require.resolve("@langfuse/native"),
        JSON.stringify({
          dimensions,
          values: packed.values.length,
          ...(previousLayoutValues > 0 && { previousLayoutValues }),
          ...settings,
          parallelLayouts,
        }),
      ],
      {
        env: { NODE_ENV: "production" },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    const output: Buffer[] = [];
    let outputLength = 0;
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
    // A status, then one int32 label and two float32 coordinates per member.
    const maximumOutputLength = 4 + embeddings.length * 12;
    let outputExceeded = false;
    const timeout = setTimeout(() => {
      profile.wallMs = performance.now() - startedAt;
      profile.cpuMs = childCpuMs(child.pid);
      reject(new TopicsFitTimeout(profile));
      child.kill("SIGKILL");
    }, FIT_DEADLINE_MS);
    child.stdout.on("data", (data: Buffer) => {
      if (outputExceeded) return;
      output.push(data);
      outputLength += data.length;
      if (outputLength > maximumOutputLength) {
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
        const message = `Topics numerical fit failed (exit code ${code}, signal ${signal}): ${errorOutput}`;
        reject(signal ? new TopicsFitKilled(message) : new Error(message));
        return;
      }
      try {
        const result = decodeNumericResult(
          Buffer.concat(output),
          embeddings.length,
        );
        resolveResult({ ...result, profile });
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.on("error", () => {
      /* Process errors are reported by close/error. */
    });
    child.stdin.end(new Uint8Array(values.buffer));
  });
}

/** Smaller label partitions use exploratory thresholds, so minority labels still cluster and continue. */
export const isSmallPartition = (size: number, exploratory: boolean) =>
  exploratory || size < 100;

/** A smaller label partition is one topic: it cannot hold two standard clusters, and its fits fragment. */
export const SINGLE_TOPIC_PARTITION_SIZE = 30;

export const partitionClusterSettings = (
  partitionSize: number,
  exploratory: boolean,
): TopicClusteringSettings =>
  topicClusterSettings(
    isSmallPartition(partitionSize, exploratory),
    undefined,
    partitionSize,
  );

export type LabelIslandCoordinates = {
  label: string;
  coordinates: readonly [number, number][];
};

/** Deterministic local disc layout for partitions too small to run UMAP/HDBSCAN. */
export function fallbackIslandCoordinates(count: number): [number, number][] {
  if (count <= 0) return [];
  if (count === 1) return [[0, 0]];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  return Array.from({ length: count }, (_, index) => {
    const radius = Math.sqrt((index + 0.5) / count);
    const angle = index * goldenAngle;
    return [radius * Math.cos(angle), radius * Math.sin(angle)];
  });
}

/**
 * Normalizes each label partition's 2D coordinates into strictly disjoint cells
 * on a deterministic grid, preserving each island's internal aspect ratio.
 */
export function packDisjointLabelIslands(
  islands: readonly LabelIslandCoordinates[],
  options?: { cellSize?: number; gap?: number },
): Map<string, [number, number][]> {
  const nonEmpty = islands.filter((island) => island.coordinates.length > 0);
  const packed = new Map<string, [number, number][]>();
  if (nonEmpty.length === 0) return packed;

  const cellSize = options?.cellSize ?? 1;
  const gap = options?.gap ?? 0.45;
  const stride = cellSize + gap;
  const columns = Math.ceil(Math.sqrt(nonEmpty.length));

  for (let index = 0; index < nonEmpty.length; index++) {
    const { label, coordinates } = nonEmpty[index];
    const col = index % columns;
    const row = Math.floor(index / columns);
    const originX = col * stride;
    const originY = -row * stride;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of coordinates) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const maxSpan = Math.max(spanX, spanY);
    const pad = cellSize * 0.08;
    const usable = cellSize - pad * 2;

    const normalized: [number, number][] =
      maxSpan <= 1e-12
        ? coordinates.map(() => [
            originX + cellSize / 2,
            originY + cellSize / 2,
          ])
        : coordinates.map(([x, y]) => {
            const scale = usable / maxSpan;
            const offsetX = pad + (usable - spanX * scale) / 2;
            const offsetY = pad + (usable - spanY * scale) / 2;
            return [
              originX + offsetX + (x - minX) * scale,
              originY + offsetY + (y - minY) * scale,
            ];
          });

    packed.set(label, normalized);
  }

  return packed;
}
