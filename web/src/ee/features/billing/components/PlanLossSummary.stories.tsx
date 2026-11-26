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

export const OnlyLoweredLimits = meta.story({
  name: "(Test) Lists a limit only when it goes down, with the organization's count beside it",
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
    // A limit that stays the same is not a loss.
    const unchanged = planLimitChanges("cloud:pro", "cloud:hobby").filter(
      (limit) => limit.direction !== "down",
    );
    for (const limit of unchanged) {
      await expect(canvas.queryByText(limit.label)).toBeNull();
    }
  },
});
