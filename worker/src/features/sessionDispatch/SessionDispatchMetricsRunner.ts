import { recordGauge, redis } from "@langfuse/shared/src/server";
import { PeriodicRunner } from "../../utils/PeriodicRunner";
import { isSessionDispatchEnabled, sessionDispatchConfig } from "./config";
import {
  getSessionRecordingBoundsKey,
  getSessionRecordingKeys,
} from "./sessionRecording";

const METRIC_PREFIX = "langfuse.session_dispatch";
const BOUNDS_SAMPLE_SIZE = 20;
// EVAL applies the client's key prefix and routes keys to their cluster slot; raw MEMORY commands do neither.
const MEMORY_SCRIPT = `
local result = {
  redis.call('MEMORY', 'USAGE', KEYS[1], 'SAMPLES', 5) or 0,
  redis.call('ZCARD', KEYS[1]),
  redis.call('MEMORY', 'USAGE', KEYS[2], 'SAMPLES', 5) or 0,
  redis.call('HLEN', KEYS[2])
}
return result
`;
const BOUNDS_MEMORY_SCRIPT = `
local result = {}
for i = 1, #KEYS do
  table.insert(result, redis.call('MEMORY', 'USAGE', KEYS[i]) or 0)
end
return result
`;

/** Memory of the session maps; `events-dispatch-queue` depth is reported with the trace dispatch metrics. */
export class SessionDispatchMetricsRunner extends PeriodicRunner {
  constructor() {
    super("session_dispatch_metrics");
  }

  protected get name(): string {
    return "session-dispatch-metrics";
  }

  protected get defaultIntervalMs(): number {
    return 60_000;
  }

  /** Bounds are one key per session without an index; sample a few pending sessions' bounds per shard instead of scanning. */
  protected async execute(): Promise<void> {
    if (!isSessionDispatchEnabled()) return;
    if (!redis) throw new Error("Session dispatch metrics require Redis");
    const totals = [0, 0, 0, 0];
    let sampledBoundsBytes = 0;
    let sampledBoundsKeys = 0;
    for (let shard = 0; shard < sessionDispatchConfig.shardCount; shard++) {
      const { due, pending } = getSessionRecordingKeys(shard);
      const values = (await redis.eval(
        MEMORY_SCRIPT,
        2,
        due,
        pending,
      )) as number[];
      values.forEach((value, index) => (totals[index] += Number(value)));
      const members = (await redis.hrandfield(pending, BOUNDS_SAMPLE_SIZE)) as
        | string[]
        | null;
      if (!members || members.length === 0) continue;
      const keys = members.map((member) =>
        getSessionRecordingBoundsKey(shard, member),
      );
      const sizes = (await redis.eval(
        BOUNDS_MEMORY_SCRIPT,
        keys.length,
        ...keys,
      )) as number[];
      for (const size of sizes) {
        if (Number(size) > 0) {
          sampledBoundsBytes += Number(size);
          sampledBoundsKeys++;
        }
      }
    }
    // Every eligible worker emits the same global snapshot; aggregate with max or latest, never sum.
    ["due", "pending"].forEach((key, index) => {
      recordGauge(`${METRIC_PREFIX}.redis_key_bytes`, totals[index * 2], {
        key,
        shard: "total",
        unit: "bytes",
      });
      recordGauge(`${METRIC_PREFIX}.redis_key_entries`, totals[index * 2 + 1], {
        key,
        shard: "total",
        unit: "records",
      });
    });
    if (sampledBoundsKeys === 0) return;
    recordGauge(
      `${METRIC_PREFIX}.redis_key_bytes`,
      Math.round(sampledBoundsBytes / sampledBoundsKeys),
      { key: "bounds", shard: "sampled_mean", unit: "bytes" },
    );
  }
}
