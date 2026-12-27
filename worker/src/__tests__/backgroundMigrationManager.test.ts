import { randomUUID } from "crypto";
import { prisma } from "@langfuse/shared/src/db";
import { afterEach, expect, it, vi } from "vitest";
import { BackgroundMigrationManager } from "../backgroundMigrations/backgroundMigrationManager";

// heartBeat and activeMigration are private: run() only reaches them through a
// migration script that is loaded from disk.
const manager = BackgroundMigrationManager as unknown as {
  activeMigration: { id: string } | undefined;
  heartBeat: () => Promise<void>;
};

afterEach(() => {
  manager.activeMigration = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("keeps the heartbeat running when a lock renewal fails", async () => {
  vi.useFakeTimers();
  const renewLock = vi
    .spyOn(prisma.backgroundMigration, "updateMany")
    .mockRejectedValueOnce(new Error("Can't reach database server"))
    .mockResolvedValue({ count: 1 });
  manager.activeMigration = { id: randomUUID() };

  await expect(manager.heartBeat()).resolves.toBeUndefined();
  await vi.advanceTimersByTimeAsync(15_000);

  expect(renewLock).toHaveBeenCalledTimes(2);
});
