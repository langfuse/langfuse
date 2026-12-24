import * as React from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Preview,
  Section,
  Tailwind,
  Text,
} from "@react-email/components";

interface FeatureEnablementRequestTemplateProps {
  requesterName: string;
  requesterEmail: string;
  featureName: string;
  /** Verb phrase for what the admin is asked to do, e.g. "enable" or "set up". */
  actionVerb?: "enable" | "set up";
  /** What the admin has to turn on in organization settings, e.g. "AI features". */
  settingName?: string;
  /** Instruction used instead of `settingName` for dedicated setup flows. */
  setupInstructions?: string;
  /** Primary button label. Defaults to "Open organization settings". */
  actionLabel?: string;
  orgName: string;
  receiverEmail: string;
  settingsLink: string;
  emailFromAddress: string;
}

export const FeatureEnablementRequestTemplate = ({
  requesterName,
  requesterEmail,
  featureName,
  actionVerb = "enable",
  settingName,
  setupInstructions,
  actionLabel = "Open organization settings",
  orgName,
  receiverEmail,
  settingsLink,
  emailFromAddress,
}: FeatureEnablementRequestTemplateProps) => {
  const previewText = `${requesterName} asked you to ${actionVerb} ${featureName}`;
  const headingAction = actionVerb === "set up" ? "Set up" : "Enable";

  return (
    <Html>
      <Head />
      <Preview>{previewText}</Preview>
      <Tailwind>
        <Body className="mx-auto my-auto bg-background font-sans">
          <Container className="mx-auto my-10 w-[465px] rounded border border-solid border-[#eaeaea] p-5">
            <Section className="mt-8">
              <Img
                src="https://static.langfuse.com/langfuse_logo_transactional_email.png"
                width="40"
                height="26"
                alt="Langfuse"
                className="mx-auto my-0"
              />
            </Section>
            <Heading className="mx-0 my-[30px] p-0 text-center text-2xl font-normal text-black">
              {headingAction} <strong>{featureName}</strong> for{" "}
              <strong>{orgName}</strong>
            </Heading>
            <Text className="text-sm leading-6 text-black">Hello,</Text>
            <Text className="text-sm leading-6 text-black">
              <strong>{requesterName}</strong> (
              <span className="text-blue-600 no-underline">
                {requesterEmail}
              </span>
              ) would like to use <strong>{featureName}</strong> in the{" "}
              <strong>{orgName}</strong> organization on Langfuse.{" "}
              {settingName ? (
                <>
                  To make it available, enable <strong>{settingName}</strong> in
                  the organization settings.
                </>
              ) : (
                <>
                  To make it available,{" "}
                  {setupInstructions ?? `set up ${featureName} in Langfuse`}.
                </>
              )}
            </Text>
            <Section className="mb-4 mt-8 text-center">
              {/* Note: settingsLink always refers to a root langfuse url and is not vulnerable to hyperlink injection attacks */}
              <Button
                className="rounded bg-black px-5 py-3 text-center text-xs font-semibold text-white no-underline"
                href={settingsLink}
              >
                {actionLabel}
              </Button>
            </Section>
            <Text className="text-sm leading-6 text-black">
              or copy and paste this URL into your browser:{" "}
              <span className="break-all text-blue-600 no-underline">
                {settingsLink}
              </span>
            </Text>
            <Hr className="mx-0 my-[26px] w-full border border-solid border-[#eaeaea]" />
            <Text className="text-xs leading-6 text-[#666666]">
              This email was sent to{" "}
              <span className="text-black">{receiverEmail}</span> because you
              are an admin of {orgName}. It was sent from{" "}
              <span className="text-black">{emailFromAddress}</span>.
            </Text>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
};
