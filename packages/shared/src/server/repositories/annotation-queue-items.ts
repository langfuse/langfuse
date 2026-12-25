import { chunk } from "lodash";
import { AnnotationQueueObjectType, prisma } from "../../db";
import { getExpiredTraceIds } from "./traces";

/**
 * Delete annotation queue items that reference any of the given objects.
 *
 * Annotation queue items point at traces/observations via `objectId` with no
 * foreign key to the underlying ClickHouse data. When that data is deleted
 * (manual/batch trace deletion or data retention) the queue items would otherwise
 * be left behind as orphans that render "Trace not found" in the review UI.
 * Callers pass the ids that are being removed so the matching items are cleaned up
 * in the same operation. See langfuse/langfuse#12852.
 *
 * @returns the number of deleted annotation queue items.
 */
export const deleteAnnotationQueueItemsByObjectIds = async ({
  projectId,
  objectType,
  objectIds,
}: {
  projectId: string;
  objectType: AnnotationQueueObjectType;
  objectIds: string[];
}): Promise<number> => {
  if (objectIds.length === 0) return 0;

  const { count } = await prisma.annotationQueueItem.deleteMany({
    where: {
      projectId,
      objectType,
      objectId: { in: objectIds },
    },
  });

  return count;
};

/**
 * Data retention: delete the TRACE items whose trace has no data left after
 * `beforeDate`. Call it BEFORE deleting that trace data: the lookup needs the
 * expiring rows, so a retry after a failed delete must still find them.
 * OBSERVATION and SESSION items are not covered.
 *
 * @returns the number of deleted annotation queue items.
 */
export const deleteExpiredTraceAnnotationQueueItems = async (
  projectId: string,
  beforeDate: Date,
  onChunk?: () => Promise<void>,
): Promise<number> => {
  const items = await prisma.annotationQueueItem.findMany({
    where: { projectId, objectType: AnnotationQueueObjectType.TRACE },
    select: { objectId: true },
  });
  const referencedTraceIds = [...new Set(items.map((item) => item.objectId))];

  let count = 0;
  for (const traceIds of chunk(referencedTraceIds, 1000)) {
    count += await deleteAnnotationQueueItemsByObjectIds({
      projectId,
      objectType: AnnotationQueueObjectType.TRACE,
      objectIds: await getExpiredTraceIds(projectId, traceIds, beforeDate),
    });
    await onChunk?.();
  }
  return count;
};
