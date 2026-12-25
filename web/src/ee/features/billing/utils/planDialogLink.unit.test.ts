import {
  lockFromQuery,
  planDialogHref,
  planDialogSourceFromQuery,
  planFromQuery,
  withoutPlanDialogParams,
} from "@/src/ee/features/billing/utils/planDialogLink";

describe("plan dialog link", () => {
  it("builds a billing link that asks for the plan dialog", () => {
    expect(planDialogHref("org-1", "sidebar")).toBe(
      "/organization/org-1/settings/billing?plans=open&source=sidebar",
    );
  });

  it("names the plan to open on, and reads it back", () => {
    const href = planDialogHref("org-1", "lock", "cloud:team");
    expect(href).toBe(
      "/organization/org-1/settings/billing?plans=open&source=lock&plan=team",
    );
    const query = Object.fromEntries(new URLSearchParams(href.split("?")[1]));
    expect(planFromQuery(query)).toBe("cloud:team");
    expect(planFromQuery({ plans: "open", plan: "gold" })).toBeNull();
  });

  it("reads the source of a link it built", () => {
    expect(planDialogSourceFromQuery({ plans: "open", source: "coupon" })).toBe(
      "coupon",
    );
  });

  it("treats an unknown or missing source as a plain link", () => {
    expect(planDialogSourceFromQuery({ plans: "open", source: "x" })).toBe(
      "link",
    );
    expect(planDialogSourceFromQuery({ plans: "open" })).toBe("link");
  });

  it("asks for nothing without the plans parameter", () => {
    expect(planDialogSourceFromQuery({ source: "sidebar" })).toBeNull();
    expect(planDialogSourceFromQuery({ plans: "closed" })).toBeNull();
  });

  it("drops only its own parameters from a query", () => {
    expect(
      withoutPlanDialogParams({
        organizationId: "org-1",
        plans: "open",
        source: "sidebar",
        plan: "pro",
      }),
    ).toEqual({ organizationId: "org-1" });
  });

  it("names the lock a link came from, and reads only real lock ids back", () => {
    expect(planDialogHref("org-1", "lock", "cloud:team", "admin-api")).toBe(
      "/organization/org-1/settings/billing?plans=open&source=lock&plan=team&lock=admin-api",
    );
    expect(lockFromQuery({ lock: "admin-api" })).toBe("admin-api");
    expect(lockFromQuery({ lock: "toString" })).toBeNull();
    expect(lockFromQuery({ lock: "made-up" })).toBeNull();
    expect(lockFromQuery({})).toBeNull();
  });

  it("drops the lock with its other parameters", () => {
    expect(
      withoutPlanDialogParams({ plans: "open", source: "lock", lock: "sso" }),
    ).toEqual({});
  });
});
