import { type ComponentProps } from "react";

import preview from "@/.storybook/preview";
import { BillingUsageChart } from "./BillingUsageChart";

const args: ComponentProps<typeof BillingUsageChart> = {
  usage: {
    usageCount: 4_312_900,
    usageType: "units",
    billingPeriod: {
      start: new Date("2026-12-10T00:00:00Z"),
      end: new Date("2027-01-10T00:00:00Z"),
    },
  },
  planLimit: 50_000,
  plan: "cloud:pro",
  ingestionLimits: {
    settingsHref: "/organization/org-1/settings/ingestion-limits",
    orgLimits: [],
    hasProjectLimits: false,
  },
};

const meta = preview.meta({
  component: BillingUsageChart,
  args,
});

export const Default = meta.story({});

export const WithIngestionLimits = meta.story({
  args: {
    ingestionLimits: {
      settingsHref: "/organization/org-1/settings/ingestion-limits",
      orgLimits: [
        { interval: "MONTHLY", limitValue: 5_000_000 },
        { interval: "DAILY", limitValue: 250_000 },
      ],
      hasProjectLimits: false,
    },
  },
});

export const FreePlan = meta.story({
  args: {
    usage: args.usage && { ...args.usage, usageCount: 31_200 },
    plan: "cloud:hobby",
  },
});

export const Loading = meta.story({
  args: { usage: undefined, ingestionLimits: undefined },
});
