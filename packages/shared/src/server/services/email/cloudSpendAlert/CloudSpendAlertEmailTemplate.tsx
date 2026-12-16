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
  Link,
  Preview,
  Section,
  Text,
  Tailwind,
  Row,
  Column,
} from "@react-email/components";

export interface CloudSpendAlertProjectBreakdownItem {
  projectId: string;
  projectName: string;
  usage: number;
}

interface CloudSpendAlertEmailProps {
  organizationName: string;
  alertTitle: string;
  alertType?: "SPEND" | "UNITS";
  currentSpend: number;
  threshold: number;
  billingUrl: string;
  usageByProjectUrl: string;
  periodLabel?: string;
  projectBreakdown?: CloudSpendAlertProjectBreakdownItem[];
  detectedAtUtc?: string;
  receiverEmail: string;
}

const formatUnits = (n: number) => Math.round(n).toLocaleString("en-US");

export const CloudSpendAlertEmailTemplate = ({
  organizationName,
  alertTitle,
  alertType = "SPEND",
  currentSpend,
  threshold,
  billingUrl,
  usageByProjectUrl,
  periodLabel,
  projectBreakdown,
  detectedAtUtc,
  receiverEmail,
}: CloudSpendAlertEmailProps) => {
  const isUnits = alertType === "UNITS";
  const formattedCurrent = isUnits
    ? formatUnits(currentSpend)
    : `$${currentSpend.toFixed(2)}`;
  const formattedThreshold = isUnits
    ? formatUnits(threshold)
    : `$${threshold.toFixed(2)}`;
  const topProjects = projectBreakdown?.slice(0, 10) ?? [];
  const otherProjectsUsage = (projectBreakdown?.slice(10) ?? []).reduce(
    (sum, item) => sum + item.usage,
    0,
  );

  return (
    <Html>
      <Head />
      <Preview>
        {isUnits
          ? `Usage alert · ${organizationName} reached ${formattedThreshold} billable units`
          : `Spend alert · ${organizationName} reached ${formattedThreshold}`}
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
                {isUnits
                  ? `Usage alert: ${alertTitle}`
                  : `Spend alert: ${alertTitle}`}
              </Heading>
              <Text className="text-gray-700 text-sm leading-6">
                {isUnits
                  ? `This is a notification you configured for "${organizationName}". Your current billing period billable units (traces, observations, scores, and facet results) have reached the threshold you set. There are no service interruptions or immediate billing actions.`
                  : `This is a notification you configured for "${organizationName}". It indicates your current billing cycle spend has reached the limit you set. There are no service interruptions or immediate billing actions.`}
              </Text>
            </Section>

            <Section className="mt-8">
              <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
                <Row>
                  <Column className="text-center">
                    <Text className="text-gray-600 text-sm font-medium m-0 mb-1">
                      {isUnits
                        ? "Current Usage (billable units)"
                        : "Current Spend (USD)"}
                    </Text>
                    <Text className="text-2xl font-bold text-gray-900 m-0">
                      {formattedCurrent}
                    </Text>
                  </Column>
                  <Column className="text-center">
                    <Text className="text-gray-600 text-sm font-medium m-0 mb-1">
                      {isUnits
                        ? "Alert Threshold (billable units)"
                        : "Alert Threshold (USD)"}
                    </Text>
                    <Text className="text-2xl font-bold text-gray-900 m-0">
                      {formattedThreshold}
                    </Text>
                  </Column>
                </Row>
                {periodLabel ? (
                  <Row>
                    <Column className="text-center">
                      <Text className="text-gray-600 text-xs font-medium mt-3 mb-0">
                        Billing period
                      </Text>
                      <Text className="text-sm text-gray-900 m-0">
                        {periodLabel}
                      </Text>
                    </Column>
                  </Row>
                ) : null}
                {detectedAtUtc ? (
                  <Row>
                    <Column className="text-center">
                      <Text className="text-gray-600 text-xs font-medium mt-3 mb-0">
                        Detected at (UTC)
                      </Text>
                      <Text className="text-sm text-gray-900 m-0">
                        {detectedAtUtc}
                      </Text>
                    </Column>
                  </Row>
                ) : null}
              </div>
            </Section>

            {isUnits && topProjects.length > 0 ? (
              <Section className="mt-6">
                <Text className="text-gray-900 text-sm font-semibold m-0 mb-2">
                  Usage by project
                </Text>
                <div className="bg-gray-50 border border-gray-200 rounded-lg p-3">
                  {topProjects.map((item) => (
                    <Row key={item.projectId} className="mb-1">
                      <Column className="text-left">
                        <Text className="text-gray-700 text-xs m-0">
                          {item.projectName}
                        </Text>
                      </Column>
                      <Column className="text-right">
                        <Text className="text-gray-900 text-xs font-medium m-0">
                          {formatUnits(item.usage)}
                        </Text>
                      </Column>
                    </Row>
                  ))}
                  {otherProjectsUsage > 0 ? (
                    <Row className="mt-1">
                      <Column className="text-left">
                        <Text className="text-gray-500 text-xs m-0">
                          Other projects
                        </Text>
                      </Column>
                      <Column className="text-right">
                        <Text className="text-gray-700 text-xs font-medium m-0">
                          {formatUnits(otherProjectsUsage)}
                        </Text>
                      </Column>
                    </Row>
                  ) : null}
                </div>
              </Section>
            ) : null}

            {isUnits ? (
              <Section className="mt-6">
                <Text className="text-gray-700 text-sm leading-6 m-0">
                  To reduce billable units, see{" "}
                  <Link
                    href="https://langfuse.com/faq/all/unwanted-http-database-spans#reduce-billable-units"
                    className="text-black underline"
                  >
                    Find and drop non-LLM spans
                  </Link>
                  .
                </Text>
                <Text className="text-gray-700 text-sm leading-6 m-0 mt-2">
                  To see which projects use these units, open{" "}
                  <Link
                    href={usageByProjectUrl}
                    className="text-black underline"
                  >
                    See usage by project
                  </Link>
                  .
                </Text>
              </Section>
            ) : null}

            <Section className="mt-8 text-center">
              <Button
                className="rounded bg-black px-5 py-3 text-center text-xs font-semibold text-white no-underline"
                href={billingUrl}
              >
                {isUnits
                  ? "View Billing & Manage Usage Alerts"
                  : "View Billing & Manage Spend Alerts"}
              </Button>
            </Section>

            <Section className="mt-8">
              <Heading className="text-black text-[18px] font-semibold">
                No immediate action required
              </Heading>
              <Text className="text-gray-700 text-sm leading-6">
                • Ingestions and billing continue as normal
                <br />• This email is informational; it reflects a threshold you
                configured
                <br />• Manage thresholds or review usage in your billing
                settings
                <br />• This alert won’t trigger again until the next billing
                cycle
              </Text>
            </Section>

            <Hr className="border border-solid border-[#eaeaea] my-[26px] mx-0 w-full" />

            <Section>
              <Text className="text-[#666666] text-[12px] leading-[24px]">
                This email was sent to {receiverEmail} regarding{" "}
                {isUnits ? "usage" : "spend"} alerts for &quot;
                {organizationName}&quot;.
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
};
