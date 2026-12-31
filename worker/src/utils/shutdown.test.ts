import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkerManager } from "../queues/workerManager";

const shutdownInstrumentation = vi.hoisted(() =>
  vi.fn().mockResolvedValue(undefined),
);

vi.mock("../instrumentation", () => ({ shutdownInstrumentation }));
vi.mock("@langfuse/shared/src/server", () => ({
  logger: { info: vi.fn(), warn: vi.fn() },
  disconnectAllRedisInstances: vi.fn().mockReturnValue(0),
  ClickHouseClientManager: {
    getInstance: () => ({ closeAllConnections: vi.fn() }),
  },
}));
vi.mock("@langfuse/shared/src/db", () => ({
  prisma: { $disconnect: vi.fn() },
}));
vi.mock("../services/ClickhouseWriter", () => ({
  ClickhouseWriter: { shutdownAll: vi.fn() },
}));
vi.mock("../features/health", () => ({ setSigtermReceived: vi.fn() }));
vi.mock("../index", () => ({ server: undefined }));
vi.mock("../queues/workerManager", () => ({
  WorkerManager: { closeWorkers: vi.fn() },
}));
vi.mock("../features/blobstorage/inFlightExports", () => ({
  abortBlobExportsForShutdown: vi.fn(),
  logInFlightBlobExportsOnShutdown: vi.fn(),
}));
vi.mock("../features/in-app-agent/executeInAppAgentRun", () => ({
  abortActiveInAppAgentRuns: vi.fn(),
}));
vi.mock("../backgroundMigrations/backgroundMigrationManager", () => ({
  BackgroundMigrationManager: { close: vi.fn() },
}));
vi.mock("../app", () => ({
  batchProjectCleaners: [],
  batchDataRetentionCleaners: [],
  mediaRetentionCleaner: null,
  inAppAgentRetentionCleaner: null,
  batchProjectMediaCleaner: null,
  batchProjectBlobCleaner: null,
  eventsDispatchTranscriptCleaner: null,
  batchTraceDeletionCleaner: null,
  traceDeleteBatchActionRunner: null,
  inAppAgentIntegrityRunner: null,
  deletedMaskCleaner: null,
  auditLogRelay: null,
  queueMetricsRunner: null,
  monitorRunners: [],
  inAppAgentDlqRetryRunner: null,
  traceDispatcher: null,
  traceDispatchMetricsRunner: null,
  topicsNightlyRefitRunner: null,
}));

describe("worker signal shutdown", () => {
  const exit = vi
    .spyOn(process, "exit")
    .mockImplementation(() => undefined as never);

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });
  afterAll(() => exit.mockRestore());

  it("shuts down telemetry and exits after the drain", async () => {
    const { onShutdown } = await import("./shutdown");
    await onShutdown("SIGTERM");

    expect(shutdownInstrumentation).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);
    expect(shutdownInstrumentation.mock.invocationCallOrder[0]).toBeLessThan(
      exit.mock.invocationCallOrder[0],
    );
  });

  it("does not exit successfully when a fatal error arrives during signal shutdown", async () => {
    let finishDrain!: () => void;
    vi.mocked(WorkerManager.closeWorkers).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishDrain = resolve;
        }),
    );
    const { onShutdown, drainAndClose } = await import("./shutdown");
    const signal = onShutdown("SIGTERM");
    await vi.waitFor(() =>
      expect(WorkerManager.closeWorkers).toHaveBeenCalledOnce(),
    );
    const fatal = drainAndClose(true);
    finishDrain();
    await Promise.all([signal, fatal]);

    expect(exit).not.toHaveBeenCalledWith(0);
  });

  it("exits after the drain when telemetry shutdown fails", async () => {
    shutdownInstrumentation.mockRejectedValueOnce(new Error("export failed"));
    const { onShutdown } = await import("./shutdown");

    await onShutdown("SIGTERM");

    expect(exit).toHaveBeenCalledWith(0);
  });
});
