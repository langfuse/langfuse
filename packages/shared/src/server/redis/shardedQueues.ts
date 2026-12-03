import { Queue } from "bullmq";
import { QueueName } from "../queues";
import { CodeEvalExecutionQueue } from "./codeEvalExecutionQueue";
import {
  EvalExecutionQueue,
  SecondaryEvalExecutionQueue,
} from "./evalExecutionQueue";
import { getQueue } from "./getQueue";
import { IngestionQueue, SecondaryIngestionQueue } from "./ingestionQueue";
import { LLMAsJudgeExecutionQueue } from "./llmAsJudgeExecutionQueue";
import {
  OtelIngestionQueue,
  SecondaryOtelIngestionQueue,
} from "./otelIngestionQueue";
import { TopicsTraceQueue } from "./topicsTraceQueue";
import { TraceUpsertQueue } from "./traceUpsert";

type ShardedQueueDef = {
  baseQueueName: QueueName;
  getShardNames: () => string[];
  getInstance: (shardName: string) => Queue | null;
};

// The one list of sharded queues. `getQueue` accepts every other queue name,
// so a queue added to `QueueName` must be handled in exactly one of the two.
export const SHARDED_QUEUES = [
  {
    baseQueueName: QueueName.IngestionQueue,
    getShardNames: () => IngestionQueue.getShardNames(),
    getInstance: (shard) => IngestionQueue.getInstance({ shardName: shard }),
  },
  {
    baseQueueName: QueueName.IngestionSecondaryQueue,
    getShardNames: () => SecondaryIngestionQueue.getShardNames(),
    getInstance: (shard) =>
      SecondaryIngestionQueue.getInstance({ shardName: shard }),
  },
  {
    baseQueueName: QueueName.OtelIngestionQueue,
    getShardNames: () => OtelIngestionQueue.getShardNames(),
    getInstance: (shard) =>
      OtelIngestionQueue.getInstance({ shardName: shard }),
  },
  {
    baseQueueName: QueueName.OtelIngestionSecondaryQueue,
    getShardNames: () => SecondaryOtelIngestionQueue.getShardNames(),
    getInstance: (shard) =>
      SecondaryOtelIngestionQueue.getInstance({ shardName: shard }),
  },
  {
    baseQueueName: QueueName.TraceUpsert,
    getShardNames: () => TraceUpsertQueue.getShardNames(),
    getInstance: (shard) => TraceUpsertQueue.getInstance({ shardName: shard }),
  },
  {
    baseQueueName: QueueName.EvaluationExecution,
    getShardNames: () => EvalExecutionQueue.getShardNames(),
    getInstance: (shard) =>
      EvalExecutionQueue.getInstance({ shardName: shard }),
  },
  {
    baseQueueName: QueueName.EvaluationExecutionSecondaryQueue,
    getShardNames: () => SecondaryEvalExecutionQueue.getShardNames(),
    getInstance: (shard) =>
      SecondaryEvalExecutionQueue.getInstance({ shardName: shard }),
  },
  {
    baseQueueName: QueueName.LLMAsJudgeExecution,
    getShardNames: () => LLMAsJudgeExecutionQueue.getShardNames(),
    getInstance: (shard) =>
      LLMAsJudgeExecutionQueue.getInstance({ shardName: shard }),
  },
  {
    baseQueueName: QueueName.CodeEvalExecution,
    getShardNames: () => CodeEvalExecutionQueue.getShardNames(),
    getInstance: (shard) =>
      CodeEvalExecutionQueue.getInstance({ shardName: shard }),
  },
  {
    baseQueueName: QueueName.TopicsTrace,
    getShardNames: () => TopicsTraceQueue.getShardNames(),
    getInstance: (shard) => TopicsTraceQueue.getInstance({ shardName: shard }),
  },
] as const satisfies readonly ShardedQueueDef[];

export type ShardedQueueName = (typeof SHARDED_QUEUES)[number]["baseQueueName"];

export const SHARDED_QUEUE_BASE_NAMES = new Set<QueueName>(
  SHARDED_QUEUES.map((q) => q.baseQueueName),
);

/** Every queue name, with each sharded queue expanded to its shard names. */
export function getAllQueueNames(): string[] {
  return Array.from(
    new Set([
      ...Object.values(QueueName),
      ...SHARDED_QUEUES.flatMap((q) => q.getShardNames()),
    ]),
  );
}

/**
 * Resolve a queue name (possibly a shard name like "ingestion-queue-1") to its
 * BullMQ Queue instance. Checks sharded queues first, then falls back to
 * non-sharded getQueue().
 */
export function resolveQueueInstance(queueName: string): Queue | null {
  for (const def of SHARDED_QUEUES) {
    if (queueName.startsWith(def.baseQueueName)) {
      return def.getInstance(queueName);
    }
  }

  return getQueue(queueName as Exclude<QueueName, ShardedQueueName>);
}
