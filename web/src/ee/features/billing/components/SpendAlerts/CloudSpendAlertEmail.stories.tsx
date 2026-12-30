import { CloudSpendAlertEmailTemplate } from "@langfuse/shared/src/server/services/email/cloudSpendAlert/CloudSpendAlertEmailTemplate";
import { renderToStaticMarkup } from "react-dom/server";

import preview from "@/.storybook/preview";

const meta = preview.meta({
  component: CloudSpendAlertEmailTemplate,
  args: {
    organizationName: "Acme",
    alertTitle: "Monthly budget",
    currentSpend: 512.4,
    threshold: 500,
    billingUrl:
      "https://cloud.langfuse.com/organization/org-1/settings/billing",
    ingestionLimitsUrl:
      "https://cloud.langfuse.com/organization/org-1/settings/ingestion-limits",
    detectedAtUtc: "2026-12-29 10:00",
    receiverEmail: "grace@company.com",
  },
  // Emails render a full <html> document, so they need their own frame.
  render: (args) => (
    <iframe
      title="Email preview"
      srcDoc={renderToStaticMarkup(<CloudSpendAlertEmailTemplate {...args} />)}
      className="h-[900px] w-full border-0"
    />
  ),
});

export const Default = meta.story({});
