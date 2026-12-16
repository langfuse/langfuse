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

export interface UsageThresholdProjectBreakdownItem {
  projectId: string;
  projectName: string;
  usage: number;
}

interface UsageThresholdAlertEmailTemplateProps {
  organizationName: string;
  projectName?: string;
  alertTitle: string;
  periodLabel: string;
  periodStartUtc: string;
  currentUsage: number;
  threshold: number;
  settingsUrl: string;
  detectedAtUtc?: string;
  projectBreakdown?: UsageThresholdProjectBreakdownItem[];
  receiverEmail: string;
}

const formatUnits = (value: number): string =>
  Math.round(value).toLocaleString("en-US");

export const UsageThresholdAlertEmailTemplate = ({
  organizationName,
  projectName,
  alertTitle,
  periodLabel,
  periodStartUtc,
  currentUsage,
  threshold,
  settingsUrl,
  detectedAtUtc,
  projectBreakdown,
  receiverEmail,
}: UsageThresholdAlertEmailTemplateProps) => {
  const scopeLabel = projectName
    ? `${projectName} (${organizationName})`
    : organizationName;
  const formattedUsage = formatUnits(currentUsage);
  const formattedThreshold = formatUnits(threshold);
  const topProjects = (projectBreakdown ?? []).slice(0, 10);
  const remainingProjectsCount = Math.max(
    0,
    (projectBreakdown?.length ?? 0) - topProjects.length,
  );
  const remainingProjectsUsage = (projectBreakdown ?? [])
    .slice(10)
    .reduce((sum, item) => sum + item.usage, 0);

  return (
    <Html>
      <Head />
      <Preview>
        {`Usage alert · ${scopeLabel} reached ${formattedThreshold} billable units`}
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
                Usage alert: {alertTitle}
              </Heading>
              <Text className="text-gray-700 text-sm leading-6">
                This is a notification you configured for &quot;{scopeLabel}
                &quot;. Billable units (traces, observations, scores, and facet
                results) for the {periodLabel.toLowerCase()} (from{" "}
                {periodStartUtc}) have reached the threshold you set. There are
                no service interruptions or automatic ingestion limits.
              </Text>
            </Section>

            <Section className="mt-6">
              <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
                <Row>
                  <Column className="text-center">
                    <Text className="text-gray-600 text-sm font-medium m-0 mb-1">
                      Current usage
                    </Text>
                    <Text className="text-2xl font-bold text-gray-900 m-0">
                      {formattedUsage}
                    </Text>
                    <Text className="text-gray-500 text-xs m-0">
                      billable units
                    </Text>
                  </Column>
                  <Column className="text-center">
                    <Text className="text-gray-600 text-sm font-medium m-0 mb-1">
                      Alert threshold
                    </Text>
                    <Text className="text-2xl font-bold text-gray-900 m-0">
                      {formattedThreshold}
                    </Text>
                    <Text className="text-gray-500 text-xs m-0">
                      {periodLabel}
                    </Text>
                  </Column>
                </Row>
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

            {topProjects.length > 0 ? (
              <Section className="mt-6">
                <Heading className="text-black text-[16px] font-semibold m-0 mb-2">
                  Usage breakdown by project
                </Heading>
                <div className="bg-gray-50 border border-gray-200 rounded-lg p-3">
                  {topProjects.map((item) => {
                    const share =
                      currentUsage > 0
                        ? Math.round((item.usage / currentUsage) * 100)
                        : 0;
                    return (
                      <Row key={item.projectId} className="mb-1">
                        <Column className="text-left">
                          <Text className="text-gray-800 text-xs m-0">
                            {item.projectName}
                          </Text>
                        </Column>
                        <Column className="text-right">
                          <Text className="text-gray-900 text-xs font-medium m-0">
                            {`${formatUnits(item.usage)} (${share}%)`}
                          </Text>
                        </Column>
                      </Row>
                    );
                  })}
                  {remainingProjectsCount > 0 ? (
                    <Row className="mt-1">
                      <Column className="text-left">
                        <Text className="text-gray-600 text-xs m-0">
                          {`+${remainingProjectsCount} other project${remainingProjectsCount === 1 ? "" : "s"}`}
                        </Text>
                      </Column>
                      <Column className="text-right">
                        <Text className="text-gray-700 text-xs font-medium m-0">
                          {formatUnits(remainingProjectsUsage)}
                        </Text>
                      </Column>
                    </Row>
                  ) : null}
                </div>
              </Section>
            ) : null}

            <Section className="mt-8 text-center">
              <Button
                className="rounded bg-black px-5 py-3 text-center text-xs font-semibold text-white no-underline"
                href={settingsUrl}
              >
                View usage and manage alerts
              </Button>
            </Section>

            <Section className="mt-8">
              <Heading className="text-black text-[18px] font-semibold">
                What happens next
              </Heading>
              <Text className="text-gray-700 text-sm leading-6">
                • Ingestion continues as normal
                <br />• This alert is informational and will not trigger again
                until the next period starts
                <br />• Update or add thresholds in your usage settings
              </Text>
            </Section>

            <Hr className="border border-solid border-[#eaeaea] my-[26px] mx-0 w-full" />

            <Section>
              <Text className="text-[#666666] text-[12px] leading-[24px]">
                This email was sent to {receiverEmail} regarding usage threshold
                alerts for &quot;{scopeLabel}&quot;.
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
};
