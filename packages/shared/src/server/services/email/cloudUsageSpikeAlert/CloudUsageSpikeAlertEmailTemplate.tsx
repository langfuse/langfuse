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

export interface CloudUsageSpikeAlertEmailData {
  organizationName: string;
  evaluatedAtUtc: string;
  last24hUnits: number;
  last24hUsageUsd: number;
  baselineDailyAvg: number;
  baselineDays: number;
  baselineFrozen: boolean;
  spikeMultiple: number | null;
  cycleEndDateUtc: string;
  cycleUnitsSoFar: number;
  cycleUsageUsd: number;
  projectedCycleUsageUsd: number;
  previousCycleUsageUsd: number;
  includedUnits: number;
  topProjects: UsageSpikeProjectContributor[];
}

export interface CloudUsageSpikeAlertEmailTemplateProps extends CloudUsageSpikeAlertEmailData {
  billingUrl: string;
  usageByProjectUrl: string;
  receiverEmail: string;
  supportEmail: string;
}

const formatUnits = (value: number): string =>
  Math.round(value).toLocaleString("en-US");

const formatUsd = (value: number): string =>
  `$${value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

export const CloudUsageSpikeAlertEmailTemplate = ({
  organizationName,
  evaluatedAtUtc,
  last24hUnits,
  last24hUsageUsd,
  baselineDailyAvg,
  baselineDays,
  baselineFrozen,
  spikeMultiple,
  cycleEndDateUtc,
  cycleUnitsSoFar,
  cycleUsageUsd,
  projectedCycleUsageUsd,
  previousCycleUsageUsd,
  includedUnits,
  topProjects,
  billingUrl,
  usageByProjectUrl,
  receiverEmail,
  supportEmail,
}: CloudUsageSpikeAlertEmailTemplateProps) => {
  const multipleLabel =
    spikeMultiple !== null ? `${spikeMultiple.toFixed(1)}x` : "New usage";
  const baselineLabel = baselineFrozen
    ? `Pre-spike daily avg (${baselineDays}-day)`
    : `${baselineDays}-day daily avg`;

  const billingRows: Array<{ label: string; value: string }> = [
    {
      label: "Last 24 hours",
      value: `${formatUsd(last24hUsageUsd)} (est.)`,
    },
    {
      label: "This billing cycle so far",
      value: `${formatUsd(cycleUsageUsd)} (est., ${formatUnits(cycleUnitsSoFar)} units)`,
    },
    {
      label: `Projected at ${cycleEndDateUtc} if the last 24 hours repeat`,
      value: `${formatUsd(projectedCycleUsageUsd)} (est.)`,
    },
    {
      label: "Previous billing cycle",
      value: `${formatUsd(previousCycleUsageUsd)} (est.)`,
    },
  ];

  return (
    <Html>
      <Head />
      <Preview>
        {`Usage spike · ${organizationName} ingested ${formatUnits(last24hUnits)} units in the last 24 hours (about ${formatUsd(last24hUsageUsd)})`}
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
                &quot;{organizationName}&quot; ingested{" "}
                <strong>{formatUnits(last24hUnits)} billable units</strong> in
                the 24 hours to {evaluatedAtUtc}. That is{" "}
                {spikeMultiple !== null
                  ? `${spikeMultiple.toFixed(1)}x`
                  : "well above"}{" "}
                its usual daily volume. Ingestion and billing continue as
                normal. Check for accidental loops, noisy instrumentation or a
                misconfigured collector.
              </Text>
            </Section>

            <Section className="mt-6">
              <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
                <Row>
                  <Column className="text-center">
                    <Text className="text-gray-600 text-xs font-medium m-0 mb-1">
                      Last 24 hours
                    </Text>
                    <Text className="text-xl font-bold text-gray-900 m-0">
                      {formatUnits(last24hUnits)}
                    </Text>
                    <Text className="text-gray-500 text-xs m-0">
                      billable units
                    </Text>
                  </Column>
                  <Column className="text-center">
                    <Text className="text-gray-600 text-xs font-medium m-0 mb-1">
                      {baselineLabel}
                    </Text>
                    <Text className="text-xl font-bold text-gray-900 m-0">
                      {formatUnits(baselineDailyAvg)}
                    </Text>
                    <Text className="text-gray-500 text-xs m-0">
                      units per day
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

            <Section className="mt-6">
              <Heading className="text-black text-[16px] font-bold mb-2">
                Estimated cost (not an invoice)
              </Heading>
              <div className="border border-gray-200 rounded-lg overflow-hidden">
                {billingRows.map((row, index) => (
                  <Row
                    key={row.label}
                    className={`px-3 py-2 ${index > 0 ? "border-t border-gray-200" : ""}`}
                  >
                    <Column className="text-left">
                      <Text className="text-sm text-gray-700 m-0">
                        {row.label}
                      </Text>
                    </Column>
                    <Column className="text-right">
                      <Text className="text-sm font-medium text-gray-900 m-0">
                        {row.value}
                      </Text>
                    </Column>
                  </Row>
                ))}
              </div>
              <Text className="text-gray-500 text-xs leading-5 mt-2">
                Estimated at list price, $8 per 100k units above the{" "}
                {formatUnits(includedUnits)} units included in your plan.
                Excludes plan fees, credits, discounts and tax.
                {baselineFrozen
                  ? " The baseline is frozen at the level before this spike."
                  : ""}
              </Text>
            </Section>

            {topProjects.length > 0 ? (
              <Section className="mt-6">
                <Heading className="text-black text-[16px] font-bold mb-2">
                  Top contributing projects (last 24 hours)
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
                href={usageByProjectUrl}
              >
                See usage by project
              </Button>
              <Button
                className="ml-2 rounded border border-solid border-black bg-white px-5 py-3 text-center text-xs font-semibold text-black no-underline"
                href={billingUrl}
              >
                Open billing settings
              </Button>
              <Text className="text-[#666666] text-[12px] leading-[20px] mt-3">
                Only organization owners can change billing settings and caps.
              </Text>
              <Text className="text-[#666666] text-[12px] leading-[20px] mt-2">
                To cut volume from non-LLM spans, see{" "}
                <a
                  href="https://langfuse.com/faq/all/unwanted-http-database-spans#reduce-billable-units"
                  className="text-[#666666] underline"
                >
                  Find and drop non-LLM spans
                </a>
                .
              </Text>
            </Section>

            <Hr className="border border-solid border-[#eaeaea] my-[26px] mx-0 w-full" />

            <Section>
              <Text className="text-[#666666] text-[12px] leading-[20px]">
                This automated notification was sent to {receiverEmail} because
                you are an owner or admin of &quot;{organizationName}&quot;.
                Spend alerts and usage caps are managed in{" "}
                <a href={billingUrl} className="text-[#666666] underline">
                  billing settings
                </a>
                . To stop these emails, contact{" "}
                <a
                  href={`mailto:${supportEmail}`}
                  className="text-[#666666] underline"
                >
                  {supportEmail}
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
