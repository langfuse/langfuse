import preview from "../../../../../.storybook/preview";
import {
  IngestionBlockedBannerView,
  type IngestionBlockedBannerViewProps,
} from "./IngestionBlockedBannerView";

const meta = preview.meta({
  component: IngestionBlockedBannerView,
  args: {
    scope: "organization",
    interval: "DAILY",
    limitValue: 250_000,
    resetsAtIso: "2026-12-30T00:00:00.000Z",
    managedBy: "organization",
    settingsHref: "/organization/org-1/settings/ingestion-limits",
  } as IngestionBlockedBannerViewProps,
});

export const OrganizationLimit = meta.story({});

export const ProjectLimit = meta.story({
  args: {
    scope: "project",
    interval: "MONTHLY",
    limitValue: 1_000_000_000,
    resetsAtIso: "2027-01-01T00:00:00.000Z",
    managedBy: "project",
    settingsHref: "/project/p1/settings",
  },
});

/** Viewers who cannot change the limit are told whom to ask. */
export const WithoutAccess = meta.story({ args: { settingsHref: null } });
