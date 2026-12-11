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
  /** What the admin has to turn on, e.g. "AI features". */
  settingName: string;
  orgName: string;
  receiverEmail: string;
  settingsLink: string;
  emailFromAddress: string;
}

export const FeatureEnablementRequestTemplate = ({
  requesterName,
  requesterEmail,
  featureName,
  settingName,
  orgName,
  receiverEmail,
  settingsLink,
  emailFromAddress,
}: FeatureEnablementRequestTemplateProps) => {
  const previewText = `${requesterName} asked you to enable ${featureName}`;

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
              Enable <strong>{featureName}</strong> for{" "}
              <strong>{orgName}</strong>
            </Heading>
            <Text className="text-sm leading-6 text-black">Hello,</Text>
            <Text className="text-sm leading-6 text-black">
              <strong>{requesterName}</strong> (
              <span className="text-blue-600 no-underline">
                {requesterEmail}
              </span>
              ) would like to use <strong>{featureName}</strong> in the{" "}
              <strong>{orgName}</strong> organization on Langfuse. To make it
              available, enable <strong>{settingName}</strong> in the
              organization settings.
            </Text>
            <Section className="mb-4 mt-8 text-center">
              {/* Note: settingsLink always refers to a root langfuse url and is not vulnerable to hyperlink injection attacks */}
              <Button
                className="rounded bg-black px-5 py-3 text-center text-xs font-semibold text-white no-underline"
                href={settingsLink}
              >
                Open organization settings
              </Button>
            </Section>
            <Text className="text-sm leading-6 text-black">
              or copy and paste this URL into your browser:{" "}
              <span className="text-blue-600 no-underline">{settingsLink}</span>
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
