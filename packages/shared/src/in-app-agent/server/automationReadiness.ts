import { redis } from "../../server/redis/redis";

const KEY = "langfuse:halo-automation-scheduler:ready";
export const HALO_AUTOMATION_HEARTBEAT_INTERVAL_MS = 15_000;
const TTL_MS = 45_000;
const REDIS_TIMEOUT_MS = 1_000;

async function withDeadline<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Redis timed out")),
          REDIS_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function isHaloAutomationSchedulerReady(): Promise<boolean> {
  if (redis?.status !== "ready") return false;
  try {
    return (await withDeadline(redis.get(KEY))) === "1";
  } catch {
    return false;
  }
}

export async function heartbeatHaloAutomationScheduler(): Promise<void> {
  if (redis?.status !== "ready") return;
  await withDeadline(redis.set(KEY, "1", "PX", TTL_MS));
}
