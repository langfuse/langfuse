import { expect, describe, it, vi } from "vitest";
import { randomUUID } from "crypto";
import { Job } from "bullmq";
import {
  commandClickhouse,
  createEvent,
  createEventsCh,
  createTrace,
  createTracesCh,
  createOrgProjectAndApiKey,
  deleteTracesOlderThanDays,
} from "@langfuse/shared/src/server";
import { AnnotationQueueObjectType, prisma } from "@langfuse/shared/src/db";
import { processPostgresTraceDelete } from "../features/traces/processPostgresTraceDelete";
import { handleDataRetentionProcessingJob } from "../ee/dataRetention/handleDataRetentionProcessingJob";
import { BatchDataRetentionCleaner } from "../features/batch-data-retention-cleaner";

// Retention only runs under an enterprise license.
vi.mock(
  "@langfuse/shared/src/server/ee/licenseCheck",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@langfuse/shared/src/server/ee/licenseCheck")
    >()),
    isEnterpriseLicenseAvailable: () => true,
  }),
);

// Pass-through spies, so a test can make one ClickHouse delete fail.
vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@langfuse/shared/src/server")>();
  return {
    ...actual,
    commandClickhouse: vi.fn(actual.commandClickhouse),
    deleteTracesOlderThanDays: vi.fn(actual.deleteTracesOlderThanDays),
  };
});

/**
 * Regression coverage for langfuse/langfuse#12852.
 *
 * Annotation queue items reference traces via `objectId` with no foreign key to
 * ClickHouse. Deleting the referenced trace (manually or via data retention) used
 * to leave the queue item behind, so opening it in the UI failed with
 * "Trace not found". These tests assert the items are cleaned up with the trace
 * across every trace-deletion path: manual/batch deletion, the per-project
 * retention job, and the batch retention cleaner.
 */
describe("annotation queue cleanup on trace deletion (#12852)", () => {
  const createQueueWithItem = async (
    projectId: string,
    objectId: string,
    objectType: AnnotationQueueObjectType = AnnotationQueueObjectType.TRACE,
  ) => {
    const queueId = randomUUID();
    await prisma.annotationQueue.create({
      data: { id: queueId, projectId, name: `queue-${queueId}` },
    });
    const item = await prisma.annotationQueueItem.create({
      data: { projectId, queueId, objectId, objectType },
    });
    return item.id;
  };

  const itemExists = async (id: string) =>
    (await prisma.annotationQueueItem.findUnique({ where: { id } })) !== null;

  const daysAgo = (days: number) => Date.now() - 1000 * 60 * 60 * 24 * days;

  const createProjectWithRetention = async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    await prisma.project.update({
      where: { id: projectId },
      data: { retentionDays: 7 },
    });
    return projectId;
  };

  const disableRetention = (projectId: string) =>
    prisma.project.update({
      where: { id: projectId },
      data: { retentionDays: null },
    });

  const runRetentionJob = (projectId: string) =>
    handleDataRetentionProcessingJob({
      data: { payload: { projectId, retention: 7 } },
    } as Job);

  // One queued trace per shape: expired or recent in the events table only, and
  // two that span the cutoff (within events, and across the two tables).
  const createEventTraceItems = async (projectId: string) => {
    const expired = randomUUID();
    const recent = randomUUID();
    const spanning = randomUUID();
    const acrossTables = randomUUID();
    const event = (traceId: string, days: number) =>
      createEvent({
        project_id: projectId,
        trace_id: traceId,
        start_time: daysAgo(days),
      });

    await createEventsCh([
      event(expired, 30),
      event(recent, 0),
      event(spanning, 30),
      event(spanning, 0),
      event(acrossTables, 0),
    ]);
    await createTracesCh([
      createTrace({
        id: acrossTables,
        project_id: projectId,
        timestamp: daysAgo(30),
      }),
    ]);

    return {
      expired: await createQueueWithItem(projectId, expired),
      recent: await createQueueWithItem(projectId, recent),
      spanning: await createQueueWithItem(projectId, spanning),
      acrossTables: await createQueueWithItem(projectId, acrossTables),
    };
  };

  const expectOnlyExpiredRemoved = async (
    items: Awaited<ReturnType<typeof createEventTraceItems>>,
  ) => {
    expect(await itemExists(items.expired)).toBe(false);
    expect(await itemExists(items.recent)).toBe(true);
    expect(await itemExists(items.spanning)).toBe(true);
    expect(await itemExists(items.acrossTables)).toBe(true);
  };

  describe("manual / batch trace deletion", () => {
    it("deletes annotation queue items referencing the deleted traces", async () => {
      const { projectId } = await createOrgProjectAndApiKey();

      const deletedTraceId = randomUUID();
      const keptTraceId = randomUUID();
      const deletedItemId = await createQueueWithItem(
        projectId,
        deletedTraceId,
      );
      const keptItemId = await createQueueWithItem(projectId, keptTraceId);

      // When: only the first trace is deleted
      await processPostgresTraceDelete(projectId, [deletedTraceId]);

      // Then: the item for the deleted trace is gone, the other item remains
      expect(await itemExists(deletedItemId)).toBe(false);
      expect(await itemExists(keptItemId)).toBe(true);
    });

    it("removes every queue item referencing the same deleted trace", async () => {
      const { projectId } = await createOrgProjectAndApiKey();

      const traceId = randomUUID();
      // Same trace queued in two different queues -> two items, one objectId.
      const itemA = await createQueueWithItem(projectId, traceId);
      const itemB = await createQueueWithItem(projectId, traceId);

      await processPostgresTraceDelete(projectId, [traceId]);

      expect(await itemExists(itemA)).toBe(false);
      expect(await itemExists(itemB)).toBe(false);
    });

    it("deletes only the referenced project's items, not another project's", async () => {
      const { projectId } = await createOrgProjectAndApiKey();
      const { projectId: otherProjectId } = await createOrgProjectAndApiKey();

      const sharedTraceId = randomUUID();
      const sameProjectItemId = await createQueueWithItem(
        projectId,
        sharedTraceId,
      );
      const otherProjectItemId = await createQueueWithItem(
        otherProjectId,
        sharedTraceId,
      );

      await processPostgresTraceDelete(projectId, [sharedTraceId]);

      // The item in the deleted trace's project is removed...
      expect(await itemExists(sameProjectItemId)).toBe(false);
      // ...while an item with the same objectId in another project is untouched.
      expect(await itemExists(otherProjectItemId)).toBe(true);
    });

    it("leaves OBSERVATION-type items untouched (cleanup is scoped to TRACE)", async () => {
      // Documents the intentional scope: trace cleanup only removes TRACE-type
      // items. OBSERVATION-type orphan handling is a separate follow-up.
      const { projectId } = await createOrgProjectAndApiKey();

      const traceId = randomUUID();
      const observationItemId = await createQueueWithItem(
        projectId,
        traceId,
        AnnotationQueueObjectType.OBSERVATION,
      );

      await processPostgresTraceDelete(projectId, [traceId]);

      expect(await itemExists(observationItemId)).toBe(true);
    });
  });

  describe("per-project data retention job", () => {
    it("deletes items whose trace is expired, keeping recent ones", async () => {
      const { projectId } = await createOrgProjectAndApiKey();
      await prisma.project.update({
        where: { id: projectId },
        data: { retentionDays: 7 },
      });

      const oldTraceId = randomUUID();
      const recentTraceId = randomUUID();
      await createTracesCh([
        createTrace({
          id: oldTraceId,
          project_id: projectId,
          timestamp: Date.now() - 1000 * 60 * 60 * 24 * 30, // 30d ago -> expired
        }),
        createTrace({
          id: recentTraceId,
          project_id: projectId,
          timestamp: Date.now(), // within retention -> kept
        }),
      ]);

      const oldItemId = await createQueueWithItem(projectId, oldTraceId);
      const recentItemId = await createQueueWithItem(projectId, recentTraceId);

      await handleDataRetentionProcessingJob({
        data: { payload: { projectId, retention: 7 } },
      } as Job);

      expect(await itemExists(oldItemId)).toBe(false);
      expect(await itemExists(recentItemId)).toBe(true);

      await prisma.project.update({
        where: { id: projectId },
        data: { retentionDays: null },
      });
    });

    it("removes items only for traces with no events left after the cutoff", async () => {
      const projectId = await createProjectWithRetention();
      const items = await createEventTraceItems(projectId);

      await runRetentionJob(projectId);

      await expectOnlyExpiredRemoved(items);
      await disableRetention(projectId);
    });

    it("leaves no orphan when the trace delete fails and the job is retried", async () => {
      const projectId = await createProjectWithRetention();
      const traceId = randomUUID();
      await createTracesCh([
        createTrace({
          id: traceId,
          project_id: projectId,
          timestamp: daysAgo(30),
        }),
      ]);
      const itemId = await createQueueWithItem(projectId, traceId);
      const { deleteTracesOlderThanDays: deleteTraces } = await vi.importActual<
        typeof import("@langfuse/shared/src/server")
      >("@langfuse/shared/src/server");
      // The data is removed, but the caller only sees a failure.
      vi.mocked(deleteTracesOlderThanDays).mockImplementationOnce(
        async (...args) => {
          await deleteTraces(...args);
          throw new Error("delete failed");
        },
      );

      await expect(runRetentionJob(projectId)).rejects.toThrow("delete failed");
      await runRetentionJob(projectId);

      expect(await itemExists(itemId)).toBe(false);
      await disableRetention(projectId);
    });
  });

  describe("batch data retention cleaner", () => {
    it("removes items only for traces with no events left after the cutoff", async () => {
      const projectId = await createProjectWithRetention();
      const items = await createEventTraceItems(projectId);

      await new BatchDataRetentionCleaner("events_core").processBatch();

      await expectOnlyExpiredRemoved(items);
      await disableRetention(projectId);
    });

    it("leaves no orphan when the batch delete fails and is run again", async () => {
      const projectId = await createProjectWithRetention();
      const traceId = randomUUID();
      await createTracesCh([
        createTrace({
          id: traceId,
          project_id: projectId,
          timestamp: daysAgo(30),
        }),
      ]);
      const itemId = await createQueueWithItem(projectId, traceId);
      const { commandClickhouse: command } = await vi.importActual<
        typeof import("@langfuse/shared/src/server")
      >("@langfuse/shared/src/server");
      vi.mocked(commandClickhouse).mockImplementationOnce(async (opts) => {
        await command(opts);
        throw new Error("delete failed");
      });

      const cleaner = new BatchDataRetentionCleaner("traces");
      await cleaner.processBatch();
      await cleaner.processBatch();

      expect(await itemExists(itemId)).toBe(false);
      await disableRetention(projectId);
    });

    it("deletes items whose trace is removed by the batch cleaner", async () => {
      const { projectId } = await createOrgProjectAndApiKey();
      await prisma.project.update({
        where: { id: projectId },
        data: { retentionDays: 7 },
      });

      const oldTraceId = randomUUID();
      const recentTraceId = randomUUID();
      await createTracesCh([
        createTrace({
          id: oldTraceId,
          project_id: projectId,
          timestamp: Date.now() - 1000 * 60 * 60 * 24 * 30, // 30d ago -> expired
        }),
        createTrace({
          id: recentTraceId,
          project_id: projectId,
          timestamp: Date.now(), // within retention -> kept
        }),
      ]);

      const oldItemId = await createQueueWithItem(projectId, oldTraceId);
      const recentItemId = await createQueueWithItem(projectId, recentTraceId);

      await new BatchDataRetentionCleaner("traces").processBatch();

      expect(await itemExists(oldItemId)).toBe(false);
      expect(await itemExists(recentItemId)).toBe(true);

      await prisma.project.update({
        where: { id: projectId },
        data: { retentionDays: null },
      });
    });
  });
});
