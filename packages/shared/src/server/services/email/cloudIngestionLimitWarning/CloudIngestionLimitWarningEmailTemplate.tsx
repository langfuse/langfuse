import React from "react";
import {
  Body,
  Button,
  Column,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Preview,
  Row,
  Section,
  Tailwind,
  Text,
} from "@react-email/components";

interface CloudIngestionLimitWarningEmailProps {
  organizationName: string;
  currentUsage: number;
  limit: number;
  billingUrl: string;
  receiverEmail: string;
  resetDate: string;
}

export const CloudIngestionLimitWarningEmailTemplate = ({
  organizationName,
  currentUsage,
  limit,
  billingUrl,
  receiverEmail,
  resetDate,
}: CloudIngestionLimitWarningEmailProps) => {
  const formattedResetDate = new Date(resetDate).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
  const usagePercent = Math.round((currentUsage / limit) * 100);

  return (
    <Html>
      <Head />
      <Preview>
        {`${organizationName} has reached ${usagePercent}% of its monthly ingestion limit (${currentUsage.toLocaleString()} / ${limit.toLocaleString()} events)`}
      </Preview>
      <Tailwind>
        <Body className="bg-background my-auto mx-auto font-sans">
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

            <Section>
              <Heading className="mx-0 my-[30px] p-0 text-center text-2xl font-normal text-black">
                Monthly Ingestion Limit Warning
              </Heading>
              <Text className="text-gray-700 text-sm leading-6">
                Your organization &quot;{organizationName}&quot; has reached{" "}
                <strong>{usagePercent}%</strong> of its configured monthly
                ingestion limit (
                <strong>{currentUsage.toLocaleString()}</strong> of{" "}
                <strong>{limit.toLocaleString()}</strong> billable events).
              </Text>
            </Section>

            <Section className="mt-8">
              <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
                <Row>
                  <Column className="text-center">
                    <Text className="text-gray-600 text-sm font-medium m-0 mb-1">
                      Current Usage
                    </Text>
                    <Text className="text-2xl font-bold text-gray-900 m-0">
                      {currentUsage.toLocaleString()}
                    </Text>
                  </Column>
                  <Column className="text-center">
                    <Text className="text-gray-600 text-sm font-medium m-0 mb-1">
                      Monthly Limit
                    </Text>
                    <Text className="text-2xl font-bold text-gray-900 m-0">
                      {limit.toLocaleString()}
                    </Text>
                  </Column>
                </Row>
              </div>
            </Section>

            <Section className="mt-8 text-center">
              <Button
                className="rounded bg-black px-5 py-3 text-center text-xs font-semibold text-white no-underline"
                href={billingUrl}
              >
                Manage Ingestion Limit
              </Button>
            </Section>

            <Section className="mt-8">
              <Heading className="text-black text-[18px] font-semibold">
                What happens at 100%?
              </Heading>
              <Text className="text-gray-700 text-sm leading-6">
                • New traces, observations, and scores will be rejected until
                the limit is raised or removed
                <br />• Existing data, dashboards, and read APIs remain
                available
                <br />• Your billing cycle resets on{" "}
                <strong>{formattedResetDate}</strong>
              </Text>
            </Section>

            <Hr className="border border-solid border-[#eaeaea] my-[26px] mx-0 w-full" />

            <Section>
              <Text className="text-[#666666] text-[12px] leading-[24px]">
                This email was sent to {receiverEmail} regarding the monthly
                ingestion limit for &quot;{organizationName}&quot;.
              </Text>
              <Text className="text-[#666666] text-[12px] leading-[24px]">
                Questions? Simply reply to this email and we&apos;ll be happy to
                help.
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
};
