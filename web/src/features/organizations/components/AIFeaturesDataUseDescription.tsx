import { SquareArrowOutUpRight } from "@langfuse/icons";

import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";

function DocsLink({ label }: { label: string }) {
  return (
    <a
      href="https://langfuse.com/security/ai-features"
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary inline-flex items-center gap-1 hover:underline"
    >
      {label}
      <SquareArrowOutUpRight size="sm" />
    </a>
  );
}

/**
 * What turning AI features on means for an organization's data. `short` is the
 * one-sentence form.
 */
export function AIFeaturesDataUseDescription({
  short = false,
}: {
  short?: boolean;
}) {
  const { isLangfuseCloud } = useLangfuseCloudRegion();

  if (short) {
    return isLangfuseCloud ? (
      <>
        When enabled, relevant data can be sent to AWS Bedrock in your data
        region for processing. <DocsLink label="Learn more in the docs." />
      </>
    ) : (
      <>
        When enabled, relevant data can be sent to the model provider configured
        by your instance administrator for processing.
      </>
    );
  }

  if (!isLangfuseCloud) {
    return (
      <>
        This setting applies to all users and projects. When enabled, Halo can
        send relevant project data to the model provider configured by your
        instance administrator.
      </>
    );
  }

  return (
    <>
      This setting applies to all users and projects. Any data <i>can</i> be
      sent to AWS Bedrock within the Langfuse data region. Your data will not be
      used to train models. Applicable HIPAA, SOC2, GDPR, and ISO 27001
      compliance remains intact.{" "}
      <DocsLink label="More details in the docs here." />
    </>
  );
}
