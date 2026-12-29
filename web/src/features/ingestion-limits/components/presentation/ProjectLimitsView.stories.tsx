import { type ComponentProps } from "react";
import { fn } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { ProjectLimitsView } from "./ProjectLimitsView";

const canDeleteProjectSet: ComponentProps<
  typeof ProjectLimitsView
>["canDelete"] = (limit) => !limit.enforcedByOrg;

const meta = preview.meta({
  component: ProjectLimitsView,
  args: {
    canEdit: true,
    canDelete: canDeleteProjectSet,
    onSet: fn(),
    onEdit: fn(),
    onDelete: fn(),
  },
});

const organizationSettingsHref =
  "/organization/org-1/settings/ingestion-limits";

const daily = {
  id: "daily",
  interval: "DAILY" as const,
  currentUnits: 41_200,
  limitValue: 100_000,
  resetsAtIso: "2026-12-30T00:00:00.000Z",
  enforcedByOrg: true,
};
const monthly = {
  ...daily,
  id: "monthly",
  interval: "MONTHLY" as const,
  currentUnits: 610_000,
  limitValue: 1_000_000,
  resetsAtIso: "2027-01-01T00:00:00.000Z",
  enforcedByOrg: false,
};
const organizationLimits = [
  { ...daily, id: "org-daily", currentUnits: 112_480, limitValue: 250_000 },
  {
    ...monthly,
    id: "org-monthly",
    currentUnits: 4_312_900,
    limitValue: 5_000_000,
  },
];

export const Default = meta.story({
  args: {
    organizationSettingsHref,
    projectLimits: [daily, monthly],
    organizationLimits,
  },
});

export const Empty = meta.story({
  args: {
    organizationSettingsHref,
    projectLimits: [],
    organizationLimits: [],
  },
});

export const Blocked = meta.story({
  args: {
    organizationSettingsHref,
    projectLimits: [{ ...daily, currentUnits: 100_000 }, monthly],
    organizationLimits,
  },
});

export const ProjectAdmin = meta.story({
  args: {
    organizationSettingsHref: null,
    projectLimits: [daily, monthly],
    organizationLimits,
  },
});
