import { IngestionLimitReachedEmailTemplate } from "@langfuse/shared/src/server/services/email/ingestionLimitReached/IngestionLimitReachedEmailTemplate";
import { renderToStaticMarkup } from "react-dom/server";

import preview from "@/.storybook/preview";

const meta = preview.meta({
  component: IngestionLimitReachedEmailTemplate,
  args: {
    orgName: "Acme",
    projectName: null,
    isManagedByOrg: true,
    interval: "daily",
    limitValue: 250_000,
    resetsAt: "Dec 30, 2026, 12:00 AM UTC",
    receiverEmail: "grace@company.com",
    link: "https://cloud.langfuse.com/organization/org-1/settings/ingestion-limits",
    emailFromAddress: "notifications@langfuse.com",
  },
  // Emails render a full <html> document, so they need their own frame.
  render: (args) => (
    <iframe
      title="Email preview"
      srcDoc={renderToStaticMarkup(
        <IngestionLimitReachedEmailTemplate {...args} />,
      )}
      className="h-[720px] w-full border-0"
    />
  ),
});

export const OrganizationLimit = meta.story({});

export const ProjectLimit = meta.story({
  args: {
    projectName: "llm-app",
    isManagedByOrg: false,
    link: "https://cloud.langfuse.com/project/p1/settings",
  },
});

export const ProjectLimitSetByOrganization = meta.story({
  args: { projectName: "llm-app" },
});
