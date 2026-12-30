import { fn } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { OrganizationLimitsView } from "./OrganizationLimitsView";

const meta = preview.meta({
  component: OrganizationLimitsView,
  args: {
    canEdit: true,
    canAddProjectLimit: true,
    onSet: fn(),
    onEdit: fn(),
    onDelete: fn(),
    onAddProjectLimit: fn(),
    onEditProjectLimit: fn(),
    onDeleteProjectLimit: fn(),
  },
});

const daily = {
  id: "org-daily",
  interval: "DAILY" as const,
  currentUnits: 112_480,
  limitValue: 250_000,
  resetsAtIso: "2026-12-30T00:00:00.000Z",
  enforcedByOrg: false,
};
const monthly = {
  ...daily,
  id: "org-monthly",
  interval: "MONTHLY" as const,
  currentUnits: 4_312_900,
  limitValue: 5_000_000,
  resetsAtIso: "2027-01-01T00:00:00.000Z",
};
const projectDaily = {
  ...daily,
  id: "project-daily",
  projectId: "p1",
  projectName: "llm-app",
  currentUnits: 41_200,
  limitValue: 100_000,
  enforcedByOrg: true,
};

export const Default = meta.story({
  args: {
    organizationLimits: [daily, monthly],
    projectLimits: [
      projectDaily,
      {
        ...projectDaily,
        id: "project-weekly",
        interval: "WEEKLY",
        currentUnits: 1_000_000,
        limitValue: 1_000_000,
        resetsAtIso: "2027-01-04T00:00:00.000Z",
        enforcedByOrg: false,
      },
      {
        ...projectDaily,
        id: "project-long",
        projectId: "p2",
        projectName: "customer-support-assistant-production-eu-central",
        interval: "MONTHLY",
        currentUnits: 2_610_000,
        limitValue: 3_000_000,
        resetsAtIso: "2027-01-01T00:00:00.000Z",
      },
    ],
  },
});

export const Empty = meta.story({
  args: { organizationLimits: [], projectLimits: [] },
});

export const Blocked = meta.story({
  args: {
    organizationLimits: [
      { ...daily, currentUnits: 250_000 },
      { ...monthly, currentUnits: 1_250_000_000, limitValue: 2_000_000_000 },
    ],
    projectLimits: [projectDaily],
  },
});

export const ReadOnly = meta.story({
  args: {
    canEdit: false,
    canAddProjectLimit: false,
    organizationLimits: [daily, monthly],
    projectLimits: [projectDaily],
  },
});
