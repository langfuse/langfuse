import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayBudgetDialog } from "./GatewayBudgetDialog";

const meta = preview.meta({
  component: GatewayBudgetDialog,
  decorators: [withOpenOverlay],
});

const args = {
  title: "Edit key budget",
  description: "Applies to requests with Search backend.",
  subject: "key" as const,
  spendLimit: { interval: "MONTHLY" as const, limitUsd: 10 },
  saveLabel: "Save changes",
  removeLabel: "Remove budget",
  modelsHref: "/organization/org-1/gateway/models",
  errorMessage: null,
  isSubmitting: false,
  onSubmit: fn(),
  onRemove: fn(),
};

export const EditKeyBudget = meta.story({ args });

export const EditGroupBudget = meta.story({
  args: {
    ...args,
    title: "Edit group budget",
    description:
      "Caps combined gateway spend across all members of Engineering.",
    subject: "group",
    spendLimit: {
      interval: "MONTHLY",
      limitUsd: 5000,
      alertThresholds: [85, 100],
    },
  },
});

export const EditGroupMemberDefaultBudget = meta.story({
  args: {
    ...args,
    title: "Edit member default budget",
    description:
      "Applies to every member of Engineering who does not have a custom user budget. Each member's spend is tracked separately.",
    subject: "groupMemberDefault",
    spendLimit: {
      interval: "MONTHLY",
      limitUsd: 300,
      alertThresholds: [85, 100],
    },
  },
});

export const WithWarningThresholds = meta.story({
  args: {
    ...args,
    spendLimit: {
      interval: "MONTHLY" as const,
      limitUsd: 100,
      alertThresholds: [85, 95, 100],
    },
  },
});

export const OrganizationBudget = meta.story({
  args: {
    ...args,
    title: "Organization budget",
    description:
      "Caps total gateway spend in this organization, across all members and keys. Key and user budgets still apply; whichever is reached first blocks the request.",
    subject: "organization",
    spendLimit: {
      interval: "MONTHLY" as const,
      limitUsd: 500,
      alertThresholds: [85, 100],
    },
    saveLabel: "Save budget",
  },
});

export const EditSeveralBudgets = meta.story({
  args: {
    ...args,
    title: "Edit 3 key budgets",
    description: "Each budget applies to requests with 3 keys.",
    warning:
      "2 of the selected keys already have a budget. Saving replaces them with this one.",
    removeLabel: "Use default budgets",
  },
});

export const NoDefault = meta.story({
  args: {
    ...args,
    title: "Default user budget",
    description:
      "Every user without their own budget gets this budget. It caps all of their gateway keys, in addition to each key's own budget.",
    subject: "user",
    spendLimit: null,
    saveLabel: "Save default",
    removeLabel: undefined,
  },
});

export const NotRecorded = meta.story({
  args: {
    ...args,
    unavailableReason:
      "Spend budgets need recorded gateway requests. Switch the gateway ingestion to usage to change one.",
  },
});

export const SaveFailed = meta.story({
  args: { ...args, errorMessage: "Try again." },
});
