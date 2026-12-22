import { fn } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { BillingMigrationNotice } from "./BillingMigrationNotice";

const startDate = new Date("2027-01-14T09:32:00Z");

const meta = preview.meta({
  component: BillingMigrationNotice,
  args: {
    planLabel: "Core",
    onContactSupport: fn(),
    migration: { status: "scheduled" as const, startDate },
  },
});

export const Scheduled = meta.story({});

export const Switched = meta.story({
  args: { migration: { status: "switched", startDate } },
});
