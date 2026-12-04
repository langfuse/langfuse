import { Readable } from "node:stream";

import {
  encodeClickhouseEvents,
  type NativeEventBlock,
  type PreparedEvent,
} from "@langfuse/native";
import type { ClickhouseClientType } from "@langfuse/shared/src/server";

import { env } from "../../env";
import type { RecordInsertType, TableName } from "./types";
import {
  clampDecimal64Fields,
  recordIdentity,
  truncateOversizedRecord,
} from "./jsonRecords";

export type ClickhouseWriteStrategy<Row> = {
  write(
    client: ClickhouseClientType,
    params: {
      table: string;
      records: Row[];
      clickhouse_settings: { log_comment: string };
    },
  ): Promise<void>;
  prepare?<R extends Row>(table: TableName, row: R): R;
  truncate?<R extends Row>(table: TableName, row: R): R;
  droppedId(row: Row): {
    project_id: string;
    trace_id: string | null | undefined;
    id: string;
  };
};

export type ClickhouseWriteStrategyFactory<Row> = {
  readonly format: "json" | "native" | "native-test";
  create(): ClickhouseWriteStrategy<Row>;
};

function jsonInsertSettings(clickhouse_settings: { log_comment: string }) {
  return {
    ...clickhouse_settings,
    // Sent with the insert only: a read-only ClickHouse profile
    // rejects a request that changes a setting.
    ...(env.LANGFUSE_CLICKHOUSE_BEST_EFFORT_DATETIME_PARSING === "true"
      ? { date_time_input_format: "best_effort" as const }
      : {}),
  };
}

/**
 * Insert JSON rows as an object-mode stream, so the client serializes them one
 * at a time. An array is joined into a single string first, which fails with
 * "RangeError: Invalid string length" once the rows exceed V8's maximum string
 * length.
 */
export function insertJsonRowsStreamed(
  client: ClickhouseClientType,
  params: {
    table: string;
    records: RecordInsertType<TableName>[];
    clickhouse_settings: { log_comment: string };
  },
): Promise<void> {
  return client
    .insert({
      table: params.table,
      format: "JSONEachRow",
      values: Readable.from(params.records),
      clickhouse_settings: jsonInsertSettings(params.clickhouse_settings),
    })
    .then(() => {});
}

const jsonWriteStrategy: ClickhouseWriteStrategy<RecordInsertType<TableName>> =
  {
    write(client, { table, records, clickhouse_settings }) {
      return client
        .insert({
          table,
          format: "JSONEachRow",
          values: records,
          clickhouse_settings: jsonInsertSettings(clickhouse_settings),
        })
        .then(() => {});
    },
    prepare: clampDecimal64Fields,
    truncate: truncateOversizedRecord,
    droppedId: recordIdentity,
  };

export const jsonWriteStrategyFactory: ClickhouseWriteStrategyFactory<
  RecordInsertType<TableName>
> = {
  format: "json",
  create: () => jsonWriteStrategy,
};

const MAX_NATIVE_RESPONSE_EXCERPT_LENGTH = 4096;

/**
 * Encode one selected row batch once, then send the owned buffers on every transport attempt.
 * Requeued rows are deliberately encoded again when they enter a later flush.
 */
function createNativeWriteStrategy(): ClickhouseWriteStrategy<PreparedEvent> {
  let encodedBlocks: Promise<NativeEventBlock[]> | undefined;

  return {
    async write(client, { table, records: events, clickhouse_settings }) {
      if (!encodedBlocks) {
        encodedBlocks = encodeClickhouseEvents(events, events.length);
      }
      const blocks = await encodedBlocks;
      const response = await client.exec({
        query: `INSERT INTO ${table} FORMAT Native`,
        // Each attempt consumes its own stream cursor. The queued buffers remain reusable.
        values: Readable.from(
          blocks.map((block) => block.bytes),
          { objectMode: false },
        ),
        clickhouse_settings: {
          ...clickhouse_settings,
          // Ask ClickHouse to finish the insert before sending response headers.
          wait_end_of_query: 1,
        },
      });

      // Successful Native INSERTs return no body. exec() checks status/headers, but does not
      // parse late exceptions in the raw HTTP 200 response body. Drain it fully and retain
      // only a short error excerpt for the writer's retry/requeue path.
      let responseExcerpt = "";
      // Decode across chunk boundaries so split UTF-8 characters remain intact.
      for await (const chunk of response.stream.setEncoding("utf8")) {
        const remainingLength =
          MAX_NATIVE_RESPONSE_EXCERPT_LENGTH - responseExcerpt.length;
        if (remainingLength <= 0) continue;

        responseExcerpt += chunk.slice(0, remainingLength);
      }

      // The length cap counts UTF-16 units; do not log half of a truncated astral character.
      responseExcerpt = responseExcerpt.replace(/[\uD800-\uDBFF]$/, "");
      if (responseExcerpt.length > 0) {
        throw new Error(
          `ClickHouse Native insert returned a non-empty response body: ${responseExcerpt}`,
        );
      }
    },
    droppedId(payload) {
      return payload.ids;
    },
  };
}

export const nativeWriteStrategyFactory: ClickhouseWriteStrategyFactory<PreparedEvent> =
  {
    format: "native",
    create: createNativeWriteStrategy,
  };

export const nativeTestWriteStrategyFactory: ClickhouseWriteStrategyFactory<PreparedEvent> =
  {
    format: "native-test",
    create: createNativeWriteStrategy,
  };
