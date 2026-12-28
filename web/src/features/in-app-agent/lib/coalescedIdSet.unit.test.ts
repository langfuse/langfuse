import { describe, expect, it, vi } from "vitest";

import { CoalescedIdSet } from "./coalescedIdSet";

const NESTED_UPDATE_LIMIT = 50;

describe("CoalescedIdSet", () => {
  it("flushes once after a burst of mutations across microtasks", async () => {
    const onFlush = vi.fn();
    const ids = new CoalescedIdSet(onFlush);
    const burst = NESTED_UPDATE_LIMIT + 5;

    for (let index = 0; index < burst; index++) {
      ids.set(`id-${index}`, true);
      await Promise.resolve();
    }

    expect(onFlush).not.toHaveBeenCalled();

    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(onFlush).toHaveBeenCalledTimes(1);
    expect(onFlush.mock.calls[0]?.[0]).toEqual(
      new Set(Array.from({ length: burst }, (_, index) => `id-${index}`)),
    );
    ids.cancelPendingFlush();
  });

  it("still flushes after cleanup cancels a pending timer", async () => {
    const onFlush = vi.fn();
    const ids = new CoalescedIdSet(onFlush);

    ids.set("stale", true);
    ids.cancelPendingFlush();
    ids.resume();
    ids.set("live", true);

    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(onFlush).toHaveBeenCalledTimes(1);
    expect(onFlush.mock.calls[0]?.[0]).toEqual(new Set(["stale", "live"]));
  });
});
