import { randomUUID } from "node:crypto";
import { TooManyRequestsError } from "../../errors/TooManyRequestsError";
import type { FilterState } from "../../types";
import type { TopicFacetOutputDefinition, TopicFacetTest } from "../../topics";
import { redis } from "../redis/redis";
import { enqueueTopicFacetTest } from "./queue";

// Until the job starts, the record outlives a wait behind other setup jobs.
const QUEUED_TTL_MS = 15 * 60_000;
const TTL_MS = {
  // Outlives the job's deadline plus an in-flight model call, so a lost job frees the project soon after.
  running: 5 * 60_000,
  done: 60 * 60_000,
  failed: 60_000,
} as const;
const HOURLY_LIMIT = 30;

// The project hash tag keeps a test's keys in one cluster slot.
const recordKey = (projectId: string, testId: string) =>
  `topics:facet-test:{${projectId}}:${testId}`;
const lockKey = (projectId: string) =>
  `topics:facet-test:{${projectId}}:running`;
const hourlyKey = (projectId: string) =>
  `topics:facet-test:{${projectId}}:hourly`;

export type TopicFacetTestInputs = {
  prompt: string;
  outputDefinition: TopicFacetOutputDefinition | null;
  traces:
    | { type: "picked"; traces: { id: string; timestamp: string }[] }
    | { type: "random"; filter: FilterState };
};

/** The record as stored: the public test plus the draft it runs. */
export type StoredTopicFacetTest = TopicFacetTest & {
  inputs: TopicFacetTestInputs;
};

// 1: claimed; 2: another test of the project runs; 3: hourly limit.
const CLAIM_SCRIPT = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 2 end
local count = redis.call('INCR', KEYS[3])
if count == 1 then redis.call('PEXPIRE', KEYS[3], 3600000) end
if count > tonumber(ARGV[4]) then return 3 end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
redis.call('SET', KEYS[2], ARGV[3], 'PX', ARGV[2])
return 1`;

// Writes only while the record is this run's and still running; a final write frees the project.
const WRITE_SCRIPT = `
local current = redis.call('GET', KEYS[1])
if not current then return 0 end
local record = cjson.decode(current)
if record.status ~= 'running' or record.runId ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
if redis.call('GET', KEYS[2]) == ARGV[1] then
  if ARGV[4] == '1' then
    redis.call('DEL', KEYS[2])
  else
    redis.call('PEXPIRE', KEYS[2], ARGV[3])
  end
end
return 1`;

export async function readTopicFacetTest(
  projectId: string,
  testId: string,
): Promise<StoredTopicFacetTest | null> {
  const value = await redis?.get(recordKey(projectId, testId));
  return value ? (JSON.parse(value) as StoredTopicFacetTest) : null;
}

/** Claims a running record and enqueues its job; one test runs per project. */
export async function startTopicFacetTest(
  projectId: string,
  inputs: TopicFacetTestInputs,
): Promise<StoredTopicFacetTest> {
  if (!redis) throw new Error("Topics facet tests require Redis.");
  const record: StoredTopicFacetTest = {
    id: randomUUID(),
    runId: randomUUID(),
    status: "running",
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
    total: 0,
    results: [],
    inputs,
  };
  const code = await redis.eval(
    CLAIM_SCRIPT,
    3,
    recordKey(projectId, record.id),
    lockKey(projectId),
    hourlyKey(projectId),
    JSON.stringify(record),
    QUEUED_TTL_MS,
    record.runId,
    HOURLY_LIMIT,
  );
  if (code === 2)
    throw new TooManyRequestsError(
      "Another test is running for this project. Try again when it finishes.",
    );
  if (code === 3)
    throw new TooManyRequestsError(
      "Too many tests this hour. Try again later.",
    );
  try {
    await enqueueTopicFacetTest(projectId, record.id, record.runId);
  } catch (error) {
    await writeTopicFacetTest(projectId, {
      ...record,
      status: "failed",
      finishedAt: Date.now(),
      error: "Could not start the test.",
    });
    throw error;
  }
  return record;
}

/** Writes progress while the record is this run's; false once it expired or was replaced. */
export async function writeTopicFacetTest(
  projectId: string,
  record: StoredTopicFacetTest,
): Promise<boolean> {
  const written = await redis?.eval(
    WRITE_SCRIPT,
    2,
    recordKey(projectId, record.id),
    lockKey(projectId),
    record.runId,
    JSON.stringify(record),
    TTL_MS[record.status],
    record.status === "running" ? "0" : "1",
  );
  return written === 1;
}
