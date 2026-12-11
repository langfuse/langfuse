import { randomUUID } from "node:crypto";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type TestContext,
} from "vitest";
import waitForExpect from "wait-for-expect";
import {
  clickhouseClient,
  createDatasetRunItem,
  createDatasetRunItemsCh,
  createObservation,
  createObservationsCh,
  createOrgProjectAndApiKey,
  createTrace,
  createTracesCh,
  queryClickhouse,
  redis,
  toClickhouseDateTime,
} from "@langfuse/shared/src/server";
import { handleEventPropagationJob } from "../features/eventPropagation/handleEventPropagationJob";
import { runExperimentBackfill } from "../features/eventPropagation/handleExperimentBackfill";
import { env } from "../env";
import { ClickhouseWriter, TableName } from "../services/ClickhouseWriter";
import { initializeEventByteAccounting } from "../services/ClickhouseWriter/eventByteAccounting";
import { skipUnlessClickhouseTablesExist } from "./helpers/clickhouseTables";

const LAST_PROCESSED_PARTITION_KEY =
  "langfuse:event-propagation:last-processed-partition";
const EXPERIMENT_BACKFILL_CURSOR_KEY =
  "langfuse:event-propagation:experiment-backfill:last-run";
const EXPERIMENT_BACKFILL_LOCK_KEY = "langfuse:experiment-backfill:lock";

let previousLastProcessedPartition: string | null = null;

async function skipUnlessEventPropagationTablesExist(
  ctx: TestContext,
): Promise<void> {
  await skipUnlessClickhouseTablesExist(
    ctx,
    [TableName.ObservationsBatchStaging, TableName.EventsFull],
    "event propagation ClickHouse tables are not enabled",
  );
}

// Old enough for the backfill throttle to let a run start.
function backfillEligibleCreatedAt(): number {
  return Date.now() - env.LANGFUSE_EXPERIMENT_BACKFILL_THROTTLE_MS - 60_000;
}

function formatClickHouseDateTime(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

describe("handleEventPropagationJob", () => {
  beforeEach(async () => {
    await initializeEventByteAccounting();
    if (!redis) throw new Error("Redis not initialized");

    previousLastProcessedPartition = await redis.get(
      LAST_PROCESSED_PARTITION_KEY,
    );
    await redis.del(LAST_PROCESSED_PARTITION_KEY);
  });

  afterEach(async () => {
    if (!redis) return;

    if (previousLastProcessedPartition === null) {
      await redis.del(LAST_PROCESSED_PARTITION_KEY);
    } else {
      await redis.set(
        LAST_PROCESSED_PARTITION_KEY,
        previousLastProcessedPartition,
      );
    }
  });

  it("propagates observation staging rows into events_full", async (ctx) => {
    await skipUnlessEventPropagationTablesExist(ctx);

    const { projectId } = await createOrgProjectAndApiKey();
    const traceId = randomUUID();
    const observationId = randomUUID();
    const oldEnoughForPropagation = Date.now() - 20 * 60 * 1000;

    await createTracesCh([
      createTrace({
        id: traceId,
        project_id: projectId,
        name: "propagation-trace",
        user_id: "propagation-user",
        session_id: "propagation-session",
        timestamp: oldEnoughForPropagation,
        created_at: oldEnoughForPropagation,
        updated_at: oldEnoughForPropagation,
        event_ts: oldEnoughForPropagation,
      }),
    ]);

    await clickhouseClient().insert({
      table: TableName.ObservationsBatchStaging,
      format: "JSONEachRow",
      values: [
        {
          ...createObservation({
            id: observationId,
            trace_id: traceId,
            project_id: projectId,
            type: "GENERATION",
            environment: "default",
            name: "propagated-observation",
            parent_observation_id: null,
            start_time: oldEnoughForPropagation,
            end_time: oldEnoughForPropagation + 1_000,
            created_at: oldEnoughForPropagation,
            updated_at: oldEnoughForPropagation,
            event_ts: oldEnoughForPropagation,
          }),
          ingestion_api_key: "pk-lf-propagation-test",
          ingestion_sdk_name: "langfuse-js",
          ingestion_sdk_version: "4.2.0",
          s3_first_seen_timestamp: toClickhouseDateTime(
            oldEnoughForPropagation,
          ),
        },
      ],
    });

    const partitionRows = await queryClickhouse<{ partition: string }>({
      query: `
        SELECT toString(tupleElement(_partition_value, 1)) AS partition
        FROM observations_batch_staging
        WHERE project_id = {projectId: String}
          AND trace_id = {traceId: String}
          AND id = {observationId: String}
        LIMIT 1
      `,
      params: {
        projectId,
        traceId,
        observationId,
      },
    });
    expect(partitionRows[0]?.partition).toBeDefined();

    const partitionCursor = formatClickHouseDateTime(
      new Date(
        new Date(
          `${partitionRows[0]!.partition.replace(" ", "T")}Z`,
        ).getTime() - 1_000,
      ),
    );
    await redis!.set(LAST_PROCESSED_PARTITION_KEY, partitionCursor);

    await handleEventPropagationJob({
      data: { id: "event-propagation-job-test" },
    } as Parameters<typeof handleEventPropagationJob>[0]);

    await waitForExpect(async () => {
      const rows = await queryClickhouse<{
        trace_id: string;
        span_id: string;
        parent_span_id: string;
        name: string;
        type: string;
        environment: string;
        ingestion_api_key: string;
        ingestion_sdk_name: string;
        ingestion_sdk_version: string;
        trace_name: string;
        user_id: string;
        session_id: string;
        source: string;
      }>({
        query: `
          SELECT
            trace_id,
            span_id,
            parent_span_id,
            name,
            type,
            environment,
            ingestion_api_key,
            ingestion_sdk_name,
            ingestion_sdk_version,
            trace_name,
            user_id,
            session_id,
            source
          FROM events_full FINAL
          WHERE project_id = {projectId: String}
            AND trace_id = {traceId: String}
            AND span_id = {observationId: String}
          LIMIT 1
        `,
        params: {
          projectId,
          traceId,
          observationId,
        },
      });

      expect(rows).toEqual([
        {
          trace_id: traceId,
          span_id: observationId,
          parent_span_id: `t-${traceId}`,
          name: "propagated-observation",
          type: "GENERATION",
          environment: "default",
          ingestion_api_key: "pk-lf-propagation-test",
          ingestion_sdk_name: "langfuse-js",
          ingestion_sdk_version: "4.2.0",
          trace_name: "propagation-trace",
          user_id: "propagation-user",
          session_id: "propagation-session",
          source: "ingestion-api-dual-write",
        },
      ]);
    }, 5_000);
  }, 15_000);
});

describe("runExperimentBackfill", () => {
  let previousCursor: string | null = null;

  beforeEach(async () => {
    if (!redis) throw new Error("Redis not initialized");
    previousCursor = await redis.get(EXPERIMENT_BACKFILL_CURSOR_KEY);
    await redis.del(EXPERIMENT_BACKFILL_LOCK_KEY);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (!redis) return;
    await redis.del(EXPERIMENT_BACKFILL_LOCK_KEY);
    if (previousCursor === null) {
      await redis.del(EXPERIMENT_BACKFILL_CURSOR_KEY);
    } else {
      await redis.set(EXPERIMENT_BACKFILL_CURSOR_KEY, previousCursor);
    }
  });

  it("links a dataset run item whose root span arrives after the first run", async (ctx) => {
    await skipUnlessClickhouseTablesExist(
      ctx,
      [TableName.EventsFull, TableName.DatasetRunItems],
      "experiment backfill ClickHouse tables are not enabled",
    );

    const projectId = randomUUID();
    const traceId = randomUUID();
    const rootObservationId = randomUUID();
    const siblingObservationId = randomUUID();
    const datasetRunId = randomUUID();
    const driCreatedAt = backfillEligibleCreatedAt();
    expect(Date.now() - driCreatedAt).toBeLessThan(
      env.LANGFUSE_EXPERIMENT_BACKFILL_MISSING_ROOT_GRACE_MS,
    );
    const observation = (id: string) =>
      createObservation({
        id,
        trace_id: traceId,
        project_id: projectId,
        parent_observation_id: null,
        start_time: driCreatedAt,
        end_time: driCreatedAt + 1_000,
        created_at: driCreatedAt,
        updated_at: driCreatedAt,
        event_ts: driCreatedAt,
      });

    await createTracesCh([
      createTrace({
        id: traceId,
        project_id: projectId,
        timestamp: driCreatedAt,
        created_at: driCreatedAt,
        updated_at: driCreatedAt,
        event_ts: driCreatedAt,
      }),
    ]);
    await createObservationsCh([observation(siblingObservationId)]);
    await createDatasetRunItemsCh([
      createDatasetRunItem({
        project_id: projectId,
        trace_id: traceId,
        observation_id: rootObservationId,
        dataset_run_id: datasetRunId,
        created_at: driCreatedAt,
        updated_at: driCreatedAt,
        event_ts: driCreatedAt,
        dataset_run_created_at: driCreatedAt,
      }),
    ]);
    await redis!.set(
      EXPERIMENT_BACKFILL_CURSOR_KEY,
      new Date(driCreatedAt - 60_000).toISOString(),
    );

    await runExperimentBackfill();

    const heldCursor = await redis!.get(EXPERIMENT_BACKFILL_CURSOR_KEY);
    expect(new Date(heldCursor!).getTime()).toBeLessThan(driCreatedAt);

    await createObservationsCh([observation(rootObservationId)]);
    await redis!.del(EXPERIMENT_BACKFILL_LOCK_KEY);

    await runExperimentBackfill();

    const rows = await queryClickhouse<{
      span_id: string;
      experiment_id: string;
    }>({
      query: `
        SELECT span_id, experiment_id
        FROM events_full FINAL
        WHERE project_id = {projectId: String}
          AND trace_id = {traceId: String}
        ORDER BY span_id
      `,
      params: { projectId, traceId },
    });
    expect(rows).toEqual(
      expect.arrayContaining([
        { span_id: rootObservationId, experiment_id: datasetRunId },
        { span_id: siblingObservationId, experiment_id: "" },
        { span_id: `t-${traceId}`, experiment_id: "" },
      ]),
    );
    expect(rows).toHaveLength(3);
  }, 30_000);

  it("drops only the trace ClickHouse rejects and moves the cursor on", async (ctx) => {
    await skipUnlessClickhouseTablesExist(
      ctx,
      [TableName.EventsFull, TableName.DatasetRunItems],
      "experiment backfill ClickHouse tables are not enabled",
    );

    const projectId = randomUUID();
    const goodTraceId = randomUUID();
    const rejectedTraceId = randomUUID();
    const datasetRunId = randomUUID();
    const driCreatedAt = backfillEligibleCreatedAt();
    const timestamps = {
      created_at: driCreatedAt,
      updated_at: driCreatedAt,
      event_ts: driCreatedAt,
    };
    const traceIds = [goodTraceId, rejectedTraceId];
    const rootObservationIds = new Map(
      traceIds.map((traceId) => [traceId, randomUUID()]),
    );

    await createTracesCh(
      traceIds.map((traceId) =>
        createTrace({
          id: traceId,
          project_id: projectId,
          timestamp: driCreatedAt,
          ...timestamps,
        }),
      ),
    );
    await createObservationsCh(
      traceIds.map((traceId) =>
        createObservation({
          id: rootObservationIds.get(traceId),
          trace_id: traceId,
          project_id: projectId,
          parent_observation_id: null,
          start_time: driCreatedAt,
          end_time: driCreatedAt + 1_000,
          ...timestamps,
        }),
      ),
    );
    await createDatasetRunItemsCh(
      traceIds.map((traceId) =>
        createDatasetRunItem({
          project_id: projectId,
          trace_id: traceId,
          observation_id: rootObservationIds.get(traceId),
          dataset_run_id: datasetRunId,
          dataset_run_created_at: driCreatedAt,
          ...timestamps,
        }),
      ),
    );
    await redis!.set(
      EXPERIMENT_BACKFILL_CURSOR_KEY,
      new Date(driCreatedAt - 60_000).toISOString(),
    );

    const insertNow = ClickhouseWriter.prototype.insertNow;
    vi.spyOn(ClickhouseWriter.prototype, "insertNow").mockImplementation(
      function (this: ClickhouseWriter, tableName, records) {
        if (records.some((record) => record.trace_id === rejectedTraceId)) {
          return Promise.reject(
            Object.assign(new Error("Cannot parse input"), {
              code: "27",
              type: "CANNOT_PARSE_INPUT_ASSERTION_FAILED",
            }),
          );
        }
        return insertNow.call(this, tableName, records);
      },
    );

    await runExperimentBackfill();

    const cursor = await redis!.get(EXPERIMENT_BACKFILL_CURSOR_KEY);
    expect(new Date(cursor!).getTime()).toBeGreaterThanOrEqual(driCreatedAt);

    const rows = await queryClickhouse<{
      trace_id: string;
      span_id: string;
      experiment_id: string;
    }>({
      query: `
        SELECT trace_id, span_id, experiment_id
        FROM events_full FINAL
        WHERE project_id = {projectId: String}
      `,
      params: { projectId },
    });
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          trace_id: goodTraceId,
          span_id: rootObservationIds.get(goodTraceId),
          experiment_id: datasetRunId,
        },
      ]),
    );
    expect(rows.map((row) => row.trace_id)).not.toContain(rejectedTraceId);
  }, 30_000);
});
