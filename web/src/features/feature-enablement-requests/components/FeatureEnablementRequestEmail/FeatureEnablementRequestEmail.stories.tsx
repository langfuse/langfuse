import { FeatureEnablementRequestTemplate } from "@langfuse/shared/src/server/services/email/featureEnablementRequest/FeatureEnablementRequestEmailTemplate";
import { renderToStaticMarkup } from "react-dom/server";

import preview from "@/.storybook/preview";
import { requestableFeatures } from "@/src/features/feature-enablement-requests/features";

const baseUrl = "https://cloud.langfuse.com";
const orgId = "org-acme";

const meta = preview.meta({
  component: FeatureEnablementRequestTemplate,
  args: {
    requesterName: "Grace Hopper",
    requesterEmail: "grace@company.com",
    orgName: "Acme",
    receiverEmail: "ada@company.com",
    emailFromAddress: "notifications@langfuse.com",
  },
  // Emails render a full <html> document, so they need their own frame.
  render: (args) => (
    <iframe
      title="Email preview"
      srcDoc={renderToStaticMarkup(
        <FeatureEnablementRequestTemplate {...args} />,
      )}
      className="h-[820px] w-full border-0"
    />
  ),
});

export const AiGateway = meta.story({
  args: {
    featureName: requestableFeatures.aiGateway.name,
    actionVerb: requestableFeatures.aiGateway.actionVerb,
    setupInstructions: requestableFeatures.aiGateway.setupInstructions,
    actionLabel: requestableFeatures.aiGateway.actionLabel,
    settingsLink: `${baseUrl}${requestableFeatures.aiGateway.settingsPath(orgId)}`,
  },
});

export const Halo = meta.story({
  args: {
    featureName: requestableFeatures.halo.name,
    actionVerb: requestableFeatures.halo.actionVerb,
    settingName: requestableFeatures.halo.settingName,
    actionLabel: requestableFeatures.halo.actionLabel,
    settingsLink: `${baseUrl}${requestableFeatures.halo.settingsPath(orgId)}`,
  },
});
