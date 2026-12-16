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

export interface UsageSpikeProjectContributor {
  projectId: string;
  projectName: string;
  units: number;
  sharePercent: number;
}

export interface CloudUsageSpikeAlertEmailTemplateProps {
  organizationName: string;
  evaluatedDateUtc: string;
  lastDayUnits: number;
  baselineDailyAvg: number;
  baselineDays: number;
  spikeMultiple: number | null;
  topProjects: UsageSpikeProjectContributor[];
  billingUrl: string;
  receiverEmail: string;
}

const formatUnits = (value: number): string =>
  Math.round(value).toLocaleString("en-US");

export const CloudUsageSpikeAlertEmailTemplate = ({
  organizationName,
  evaluatedDateUtc,
  lastDayUnits,
  baselineDailyAvg,
  baselineDays,
  spikeMultiple,
  topProjects,
  billingUrl,
  receiverEmail,
}: CloudUsageSpikeAlertEmailTemplateProps) => {
  const multipleLabel =
    spikeMultiple !== null ? `${spikeMultiple.toFixed(1)}x` : "New spike";

  return (
    <Html>
      <Head />
      <Preview>
        {`Usage spike detected · ${organizationName} ingested ${formatUnits(lastDayUnits)} billable units on ${evaluatedDateUtc}`}
      </Preview>
      <Tailwind>
        <Body className="bg-background my-auto mx-auto font-sans">
          <Container className="mx-auto my-10 w-[520px] rounded border border-solid border-[#eaeaea] p-5">
            <Section className="mt-6">
              <Img
                src="https://static.langfuse.com/langfuse_logo_transactional_email.png"
                width="40"
                height="26"
                alt="Langfuse"
                className="mx-auto my-0"
              />
            </Section>

            <Section>
              <Heading className="mx-0 my-[24px] p-0 text-center text-2xl font-normal text-black">
                Unusual usage spike detected
              </Heading>
              <Text className="text-gray-700 text-sm leading-6">
                Your organization &quot;{organizationName}&quot; ingested
                significantly more billable units on{" "}
                <strong>{evaluatedDateUtc} (UTC)</strong> than its trailing{" "}
                {baselineDays}-day daily average. Ingestion and billing continue
                as normal — this is an early heads-up so you can check for
                accidental loops, noisy instrumentation, or misconfigured
                collectors.
              </Text>
            </Section>

            <Section className="mt-6">
              <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
                <Row>
                  <Column className="text-center">
                    <Text className="text-gray-600 text-xs font-medium m-0 mb-1">
                      Last Day ({evaluatedDateUtc})
                    </Text>
                    <Text className="text-xl font-bold text-gray-900 m-0">
                      {formatUnits(lastDayUnits)}
                    </Text>
                    <Text className="text-gray-500 text-xs m-0">
                      billable units
                    </Text>
                  </Column>
                  <Column className="text-center">
                    <Text className="text-gray-600 text-xs font-medium m-0 mb-1">
                      {baselineDays}-Day Daily Avg
                    </Text>
                    <Text className="text-xl font-bold text-gray-900 m-0">
                      {formatUnits(baselineDailyAvg)}
                    </Text>
                    <Text className="text-gray-500 text-xs m-0">
                      billable units/day
                    </Text>
                  </Column>
                  <Column className="text-center">
                    <Text className="text-gray-600 text-xs font-medium m-0 mb-1">
                      Increase
                    </Text>
                    <Text className="text-xl font-bold text-amber-700 m-0">
                      {multipleLabel}
                    </Text>
                    <Text className="text-gray-500 text-xs m-0">
                      vs. baseline
                    </Text>
                  </Column>
                </Row>
              </div>
            </Section>

            {topProjects.length > 0 ? (
              <Section className="mt-6">
                <Heading className="text-black text-[16px] font-semibold mb-2">
                  Top contributing projects
                </Heading>
                <div className="border border-gray-200 rounded-lg overflow-hidden">
                  {topProjects.map((project, index) => (
                    <Row
                      key={project.projectId}
                      className={`px-3 py-2 ${index > 0 ? "border-t border-gray-200" : ""}`}
                    >
                      <Column className="text-left">
                        <Text className="text-sm font-medium text-gray-900 m-0">
                          {project.projectName}
                        </Text>
                      </Column>
                      <Column className="text-right">
                        <Text className="text-sm text-gray-700 m-0">
                          {`${formatUnits(project.units)} units (${project.sharePercent.toFixed(0)}%)`}
                        </Text>
                      </Column>
                    </Row>
                  ))}
                </div>
              </Section>
            ) : null}

            <Section className="mt-8 text-center">
              <Button
                className="rounded bg-black px-5 py-3 text-center text-xs font-semibold text-white no-underline"
                href={billingUrl}
              >
                View Usage &amp; Billing
              </Button>
            </Section>

            <Hr className="border border-solid border-[#eaeaea] my-[26px] mx-0 w-full" />

            <Section>
              <Text className="text-[#666666] text-[12px] leading-[20px]">
                This automated notification was sent to {receiverEmail} because
                you are an owner or admin of &quot;{organizationName}&quot;. You
                can opt out of usage spike notifications at any time in your{" "}
                <a href={billingUrl} className="text-[#666666] underline">
                  Usage &amp; Billing settings
                </a>
                .
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
};
