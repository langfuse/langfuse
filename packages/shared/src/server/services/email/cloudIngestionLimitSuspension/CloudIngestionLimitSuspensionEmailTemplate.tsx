import React from "react";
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

interface CloudIngestionLimitSuspensionEmailProps {
  organizationName: string;
  currentUsage: number;
  limit: number;
  billingUrl: string;
  receiverEmail: string;
  resetDate: string;
}

export const CloudIngestionLimitSuspensionEmailTemplate = ({
  organizationName,
  currentUsage,
  limit,
  billingUrl,
  receiverEmail,
  resetDate,
}: CloudIngestionLimitSuspensionEmailProps) => {
  const formattedResetDate = new Date(resetDate).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

  return (
    <Html>
      <Head />
      <Preview>
        Ingestion suspended for &quot;{organizationName}&quot; - monthly
        ingestion limit reached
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
                Ingestion Suspended
              </Heading>
              <Text className="text-gray-700 text-sm leading-6">
                Your organization &quot;{organizationName}&quot; has reached its
                configured monthly ingestion limit of{" "}
                <strong>{limit.toLocaleString()} billable events</strong>. New
                data ingestion has been suspended.
              </Text>
            </Section>

            <Section className="mt-8">
              <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-center">
                <Text className="text-red-600 text-sm font-medium m-0 mb-1">
                  Current Usage
                </Text>
                <Text className="text-3xl font-bold text-red-700 m-0">
                  {currentUsage.toLocaleString()}
                </Text>
                <Text className="text-red-600 text-xs m-0 mt-1">
                  Monthly ingestion limit: {limit.toLocaleString()} events
                </Text>
              </div>
            </Section>

            <Section className="mt-8 text-center">
              <Button
                className="rounded bg-red-600 px-5 py-3 text-center text-xs font-semibold text-white no-underline"
                href={billingUrl}
              >
                Adjust Ingestion Limit
              </Button>
            </Section>

            <Section className="mt-8">
              <Heading className="text-black text-[18px] font-semibold">
                What&apos;s affected?
              </Heading>
              <Text className="text-gray-700 text-sm leading-6">
                •{" "}
                <strong>
                  New traces, observations, and scores cannot be ingested
                </strong>
                <br />• Existing data remains accessible
                <br />• Dashboards, analytics, and read APIs continue to work
                <br />• API calls to ingestion endpoints return 403 errors
              </Text>
            </Section>

            <Section className="mt-8">
              <Heading className="text-black text-[18px] font-semibold">
                How to resume ingestion
              </Heading>
              <Text className="text-gray-700 text-sm leading-6">
                • <strong>Raise or remove the limit</strong> in Usage &amp;
                Billing to resume ingestion immediately
                <br />• Or wait until your billing cycle resets on{" "}
                <strong>{formattedResetDate}</strong>
              </Text>
            </Section>

            <Hr className="border border-solid border-[#eaeaea] my-[26px] mx-0 w-full" />

            <Section>
              <Text className="text-[#666666] text-[12px] leading-[24px]">
                This notification was sent to {receiverEmail} regarding
                ingestion suspension for &quot;{organizationName}&quot;.
              </Text>
              <Text className="text-[#666666] text-[12px] leading-[24px]">
                Need help? Simply reply to this email and we&apos;ll assist you
                right away.
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
};
