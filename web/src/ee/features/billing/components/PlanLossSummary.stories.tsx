import { expect } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { overLimitMarkers } from "@/src/ee/features/billing/fns/overLimitMarkers";
import { planLimitChanges } from "@/src/ee/features/billing/fns/planLimitChanges";
import { planLineChanges } from "@/src/ee/features/billing/fns/planLineChanges";
import { PlanLossSummary } from "./PlanLossSummary";

const meta = preview.meta({ component: PlanLossSummary });

export const EnterpriseToCore = meta.story({
  args: {
    lost: planLineChanges("cloud:enterprise", "cloud:core"),
    limits: planLimitChanges("cloud:enterprise", "cloud:core"),
    markers: {},
    targetLabel: "Core",
  },
});

export const CountBesideLoweredLimit = meta.story({
  name: "(Test) Shows the organization's count beside a lowered limit",
  args: {
    lost: planLineChanges("cloud:pro", "cloud:hobby"),
    limits: planLimitChanges("cloud:pro", "cloud:hobby"),
    markers: overLimitMarkers("cloud:hobby", {
      memberCount: 6,
      unitsThisPeriod: 180_000,
    }),
    targetLabel: "Hobby",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Users")).toBeVisible();
    await expect(canvas.getByText("You have 6")).toBeVisible();
    await expect(canvas.getByText("Alerts")).toBeVisible();
  },
});

const proToCoreLimits = planLimitChanges("cloud:pro", "cloud:core");

export const OnlyLoweredLimits = meta.story({
  name: "(Test) Lists a limit only when it goes down",
  args: {
    lost: planLineChanges("cloud:pro", "cloud:core"),
    limits: proToCoreLimits,
    markers: {},
    targetLabel: "Core",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Alerts")).toBeVisible();
    const unchanged = proToCoreLimits.filter(
      (limit) => limit.direction !== "down",
    );
    await expect(unchanged.length).toBeGreaterThan(0);
    for (const limit of unchanged) {
      await expect(canvas.queryByText(limit.label)).toBeNull();
    }
  },
});
