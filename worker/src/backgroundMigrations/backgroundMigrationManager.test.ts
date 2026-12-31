import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@langfuse/shared/src/db", () => ({
  prisma: {
    $transaction: vi.fn(),
    backgroundMigration: {
      update: vi.fn().mockResolvedValue(undefined),
      updateMany: vi.fn().mockResolvedValue(undefined),
    },
  },
  Prisma: { TransactionIsolationLevel: { Serializable: "Serializable" } },
}));
vi.mock("@langfuse/shared/src/server", () => ({
  instrumentAsync: (_options: unknown, callback: () => Promise<void>) =>
    callback(),
  logger: { info: vi.fn(), error: vi.fn() },
}));
vi.mock("../env", () => ({ env: {} }));

import { prisma } from "@langfuse/shared/src/db";
import { BackgroundMigrationManager } from "./backgroundMigrationManager";

describe("BackgroundMigrationManager shutdown", () => {
  beforeEach(() => {
    const manager = BackgroundMigrationManager as unknown as {
      closing: boolean;
      activeMigration: unknown;
    };
    manager.closing = false;
    manager.activeMigration = undefined;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("does not restart a migration after it was aborted", async () => {
    vi.useFakeTimers();

    let started!: () => void;
    const migrationStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    let finish!: () => void;
    const migrationFinished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const migration = {
      validate: vi.fn().mockResolvedValue({ valid: true }),
      run: vi.fn(async () => {
        started();
        await migrationFinished;
      }),
      abort: vi.fn().mockResolvedValue(undefined),
    };
    const manager = BackgroundMigrationManager as unknown as {
      activeMigration:
        | {
            id: string;
            name: string;
            args: Record<string, unknown>;
            migration: typeof migration;
          }
        | undefined;
    };

    vi.mocked(prisma.$transaction)
      .mockImplementationOnce(async () => {
        manager.activeMigration = {
          id: "migration-id",
          name: "migration-name",
          args: {},
          migration,
        };
      })
      .mockRejectedValue(new Error("migration restarted"));

    const run = BackgroundMigrationManager.run();
    await migrationStarted;
    const close = BackgroundMigrationManager.close();
    let closed = false;
    void close.then(() => {
      closed = true;
    });
    await vi.waitFor(() => expect(closed).toBe(true));
    finish();

    await expect(run).resolves.toBeUndefined();
    await close;
    expect(migration.abort).toHaveBeenCalledOnce();
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
