import { describe, expect, it } from "vitest";
import { getHaloSectionRoute } from "./getHaloSectionRoute";

describe("getHaloSectionRoute", () => {
  it("maps index and nested Halo automation routes to automations", () => {
    expect(getHaloSectionRoute("/project/[projectId]/halo/automations")).toBe(
      "automations",
    );
    expect(
      getHaloSectionRoute("/project/[projectId]/halo/automations/new"),
    ).toBe("automations");
    expect(
      getHaloSectionRoute(
        "/project/[projectId]/halo/automations/[automationId]",
      ),
    ).toBe("automations");
  });

  it("does not match unrelated paths sharing a prefix", () => {
    expect(
      getHaloSectionRoute("/project/[projectId]/halo/automations-settings"),
    ).toBeNull();
    expect(getHaloSectionRoute("/project/[projectId]/traces")).toBeNull();
  });
});
