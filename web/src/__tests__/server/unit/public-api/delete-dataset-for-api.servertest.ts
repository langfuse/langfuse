import { beforeEach, describe, expect, it, vi } from "vitest";
import { LangfuseNotFoundError, Prisma } from "@langfuse/shared";

const { datasetFindFirst, datasetDelete, addToDeleteDatasetQueue, auditLog } =
  vi.hoisted(() => ({
    datasetFindFirst: vi.fn(),
    datasetDelete: vi.fn(),
    addToDeleteDatasetQueue: vi.fn(),
    auditLog: vi.fn(),
  }));

vi.mock("@/src/env.mjs", () => ({ env: {} }));

vi.mock("@langfuse/shared/src/db", () => ({
  prisma: {
    dataset: {
      findFirst: datasetFindFirst,
      delete: datasetDelete,
    },
  },
}));

vi.mock("@langfuse/shared/src/server", async () => {
  const { z } = await import("zod");
  return {
    addToDeleteDatasetQueue,
    DatasetJSONSchema: z.unknown(),
    ClickHouseClientManager: {
      getInstance: () => ({ closeAllConnections: vi.fn() }),
    },
    logger: {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
  };
});

vi.mock("@langfuse/shared/src/server/clickhouse", () => ({
  ClickHouseClientManager: {
    getInstance: () => ({ closeAllConnections: vi.fn() }),
  },
}));

vi.mock("@/src/features/evals/server/addDatasetRunItemsToEvalQueue", () => ({
  addDatasetRunItemsToEvalQueue: vi.fn(),
}));

vi.mock("@/src/features/public-api/server/dataset-run-items", () => ({
  generateDatasetRunItemsForPublicApi: vi.fn(),
  getDatasetRunItemsCountForPublicApi: vi.fn(),
}));

vi.mock("@/src/features/media/server/datasetItemMediaReferences", () => ({
  datasetItemMediaReferenceKey: vi.fn(),
  resolveDatasetItemMediaReferences: vi.fn(),
}));

vi.mock("@/src/features/datasets/server/actions/createDataset", () => ({
  upsertDataset: vi.fn(),
}));

vi.mock("@/src/features/audit-logs/auditLog", () => ({
  auditLog,
}));

import { deleteDatasetForApi } from "@/src/features/datasets/server/publicDatasetService";

describe("deleteDatasetForApi", () => {
  const dataset = {
    id: "dataset-1",
    projectId: "project-1",
    name: "eval-dataset",
  };

  const input = {
    projectId: "project-1",
    orgId: "org-1",
    apiKeyId: "api-key-1",
    datasetName: "eval-dataset",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    datasetFindFirst.mockResolvedValue(dataset);
    datasetDelete.mockResolvedValue(dataset);
    addToDeleteDatasetQueue.mockResolvedValue(undefined);
    auditLog.mockResolvedValue(undefined);
  });

  it("queues ClickHouse dataset cleanup before writing the audit log", async () => {
    const result = await deleteDatasetForApi(input);

    expect(result).toEqual({ message: "Dataset successfully deleted" });
    expect(datasetDelete).toHaveBeenCalledWith({
      where: {
        id_projectId: {
          id: "dataset-1",
          projectId: "project-1",
        },
      },
    });
    expect(addToDeleteDatasetQueue).toHaveBeenCalledWith({
      deletionType: "dataset",
      projectId: "project-1",
      datasetId: "dataset-1",
    });
    expect(auditLog).toHaveBeenCalledWith({
      action: "delete",
      resourceType: "dataset",
      resourceId: "dataset-1",
      projectId: "project-1",
      orgId: "org-1",
      apiKeyId: "api-key-1",
      before: dataset,
    });
    expect(datasetDelete.mock.invocationCallOrder[0]).toBeLessThan(
      addToDeleteDatasetQueue.mock.invocationCallOrder[0],
    );
    expect(addToDeleteDatasetQueue.mock.invocationCallOrder[0]).toBeLessThan(
      auditLog.mock.invocationCallOrder[0],
    );
  });

  it("still queues ClickHouse cleanup when writing the audit log fails", async () => {
    auditLog.mockRejectedValueOnce(new Error("audit write failed"));

    await expect(deleteDatasetForApi(input)).rejects.toThrow(
      "audit write failed",
    );

    expect(addToDeleteDatasetQueue).toHaveBeenCalledOnce();
    expect(addToDeleteDatasetQueue).toHaveBeenCalledWith({
      deletionType: "dataset",
      projectId: "project-1",
      datasetId: "dataset-1",
    });
    expect(datasetDelete.mock.invocationCallOrder[0]).toBeLessThan(
      addToDeleteDatasetQueue.mock.invocationCallOrder[0],
    );
    expect(addToDeleteDatasetQueue.mock.invocationCallOrder[0]).toBeLessThan(
      auditLog.mock.invocationCallOrder[0],
    );
  });

  it("maps concurrent Prisma P2025 deletion races to LangfuseNotFoundError without queuing cleanup", async () => {
    datasetDelete.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Record to delete not found", {
        code: "P2025",
        clientVersion: "test",
      }),
    );

    await expect(deleteDatasetForApi(input)).rejects.toBeInstanceOf(
      LangfuseNotFoundError,
    );
    expect(addToDeleteDatasetQueue).not.toHaveBeenCalled();
    expect(auditLog).not.toHaveBeenCalled();
  });
});
