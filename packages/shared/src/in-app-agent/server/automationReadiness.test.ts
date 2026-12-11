import { beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({
  status: "ready",
  get: vi.fn(),
  set: vi.fn(),
}));

vi.mock("../../server/redis/redis", () => ({ redis: client }));

import {
  heartbeatHaloAutomationScheduler,
  isHaloAutomationSchedulerReady,
} from "./automationReadiness";

describe("Halo automation readiness", () => {
  beforeEach(() => {
    client.status = "ready";
    client.get.mockReset();
    client.set.mockReset();
  });

  it("recognizes a fresh scheduler heartbeat and fails closed when Redis fails", async () => {
    let value: string | null = null;
    client.set.mockImplementation(async (_key, next) => {
      value = next;
      return "OK";
    });
    client.get.mockImplementation(async () => value);

    expect(await isHaloAutomationSchedulerReady()).toBe(false);
    await heartbeatHaloAutomationScheduler();
    expect(await isHaloAutomationSchedulerReady()).toBe(true);
    client.get.mockRejectedValue(new Error("offline"));
    expect(await isHaloAutomationSchedulerReady()).toBe(false);
    client.status = "end";
    expect(await isHaloAutomationSchedulerReady()).toBe(false);
  });
});
