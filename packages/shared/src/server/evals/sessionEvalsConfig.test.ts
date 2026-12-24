import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("session evals project allowlist", () => {
  it.each([
    { region: "EU", projectId: "project-a", expected: true },
    { region: "EU", projectId: "project-c", expected: false },
    { region: undefined, projectId: "project-a", expected: false },
  ])(
    "region $region, project $projectId → $expected",
    async ({ region, projectId, expected }) => {
      vi.stubEnv("DOCKER_BUILD", undefined);
      vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", region);
      vi.stubEnv(
        "LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS",
        " project-a, ,project-b ",
      );
      const { isSessionEvalsProjectEnabled } =
        await import("./sessionEvalsConfig.js");
      expect(isSessionEvalsProjectEnabled(projectId)).toBe(expected);
    },
  );

  it.each([
    { region: "EU", allowlist: "project-a", expected: true },
    { region: "EU", allowlist: " , ", expected: false },
    { region: undefined, allowlist: "project-a", expected: false },
  ])(
    "region $region, allowlist '$allowlist' has projects → $expected",
    async ({ region, allowlist, expected }) => {
      vi.stubEnv("DOCKER_BUILD", undefined);
      vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", region);
      vi.stubEnv("LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS", allowlist);
      const { hasSessionEvalsProjects } =
        await import("./sessionEvalsConfig.js");
      expect(hasSessionEvalsProjects()).toBe(expected);
    },
  );
});
