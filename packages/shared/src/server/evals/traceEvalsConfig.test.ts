import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("trace evals deployment gate", () => {
  it("enables trace evals only on Langfuse Cloud", async () => {
    vi.stubEnv("DOCKER_BUILD", undefined);
    vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "EU");
    const cloud = await import("./traceEvalsConfig.js");
    expect(cloud.isTraceEvalsEnabled()).toBe(true);

    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", undefined);
    const selfHosted = await import("./traceEvalsConfig.js");
    expect(selfHosted.isTraceEvalsEnabled()).toBe(false);
  });
});
