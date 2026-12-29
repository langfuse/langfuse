import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("session evals deployment gate", () => {
  it.each([
    { region: "EU", expected: true },
    { region: undefined, expected: false },
  ])("region $region → $expected", async ({ region, expected }) => {
    vi.stubEnv("DOCKER_BUILD", undefined);
    vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", region);
    const { isSessionEvalsEnabled } = await import("./sessionEvalsConfig.js");
    expect(isSessionEvalsEnabled()).toBe(expected);
  });
});
