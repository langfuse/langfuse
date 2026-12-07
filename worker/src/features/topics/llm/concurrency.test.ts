import { describe, expect, it } from "vitest";
import { withProjectLlmSlot } from "./concurrency";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("withProjectLlmSlot", () => {
  it("runs immediately without a limit", async () => {
    let running = 0;
    const tasks = Array.from({ length: 50 }, async () => {
      running++;
      await tick();
      running--;
    });
    await Promise.all(
      tasks.map((t) => withProjectLlmSlot("p1", undefined, () => t)),
    );
    expect(running).toBe(0);
  });

  it("caps concurrent calls at the limit and re-reads it on every call", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const make = () =>
      withProjectLlmSlot("p2", 3, async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight--;
      });
    await Promise.all(Array.from({ length: 10 }, make));
    expect(maxInFlight).toBe(3);
    // A later call with a raised limit is not stuck at the old cap:
    // five concurrent calls now all run at once.
    await Promise.all(Array.from({ length: 5 }, () => makeWithLimit(5)));
    expect(maxInFlight).toBe(5);

    function makeWithLimit(limit: number) {
      return withProjectLlmSlot("p2", limit, async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight--;
      });
    }
  });

  it("wakes all waiters that fit after a weighted call releases several permits", async () => {
    let waiterInFlight = 0;
    let maxWaiterInFlight = 0;
    const batch = withProjectLlmSlot(
      "p4",
      3,
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      },
      3, // holds all 3 permits
    );
    await tick(); // let the batch acquire first
    const waiter = () =>
      withProjectLlmSlot(
        "p4",
        3,
        async () => {
          waiterInFlight++;
          maxWaiterInFlight = Math.max(maxWaiterInFlight, waiterInFlight);
          await new Promise((resolve) => setTimeout(resolve, 5));
          waiterInFlight--;
        },
        1,
      );
    await Promise.all([batch, waiter(), waiter(), waiter()]);
    // Peak measured on the waiters only: all three must run at once after the
    // batch released its permits. Waking a single waiter caps the peak at 1.
    expect(maxWaiterInFlight).toBe(3);
  });

  it("reserves `weight` permits so batched calls count per HTTP request", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const batch = (weight: number) =>
      withProjectLlmSlot(
        "p3",
        4,
        async () => {
          inFlight += weight;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 5));
          inFlight -= weight;
        },
        weight,
      );
    await Promise.all([batch(3), batch(3), batch(1)]);
    // 3 + 3 would exceed 4, so the second batch waits: peak stays within cap.
    expect(maxInFlight).toBeLessThanOrEqual(4);
  });
});
