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
  Link,
  Preview,
  Section,
  Tailwind,
  Text,
} from "@react-email/components";

const DROP_NON_LLM_SPANS_DOCS_URL =
  "https://langfuse.com/faq/all/unwanted-http-database-spans#reduce-billable-units";

export type CloudIngestionLimitEmailVariant = "warning" | "blocked";

export interface CloudIngestionLimitEmailTemplateProps {
  variant: CloudIngestionLimitEmailVariant;
  organizationName: string;
  currentUsage: number;
  limit: number;
  billingUrl: string;
  usageByProjectUrl: string;
  receiverEmail: string;
  resetDate: string;
}

export const CloudIngestionLimitEmailTemplate = ({
  variant,
  organizationName,
  currentUsage,
  limit,
  billingUrl,
  usageByProjectUrl,
  receiverEmail,
  resetDate,
}: CloudIngestionLimitEmailTemplateProps) => {
  const isBlocked = variant === "blocked";
  const pct = Math.round((currentUsage / limit) * 100);
  const usageStr = currentUsage.toLocaleString("en-US");
  const limitStr = limit.toLocaleString("en-US");
  const resetDateStr = new Date(resetDate).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
  const preview = isBlocked
    ? `Ingestion paused: ${organizationName} reached its monthly cap of ${limitStr} billable units`
    : `${organizationName} reached ${pct}% of its monthly ingestion cap (${limitStr} units)`;

  return (
    <Html>
      <Head />
      <Preview>{preview}</Preview>
      <Tailwind>
        <Body className="mx-auto my-auto bg-background font-sans">
          <Container className="mx-auto my-10 w-[465px] rounded border border-solid border-[#eaeaea] p-5">
            <Section className="mt-4">
              <Img
                src="https://static.langfuse.com/langfuse_logo_transactional_email.png"
                width="40"
                height="40"
                alt="Langfuse"
                className="mx-auto my-0"
              />
            </Section>
            <Heading className="mx-0 my-[24px] p-0 text-center text-2xl font-normal text-black">
              {isBlocked
                ? "Ingestion Paused for "
                : "Approaching Monthly Cap for "}
              <strong>{organizationName}</strong>
            </Heading>
            <Text className="text-sm leading-6 text-black">
              {isBlocked ? (
                <>
                  <strong>{organizationName}</strong> reached its monthly cap of{" "}
                  <strong>{limitStr} billable units</strong> ({usageStr} used).
                  New traces, observations, scores, and facet results are
                  rejected until you raise or remove the cap or the cycle resets
                  on <strong>{resetDateStr}</strong>.
                </>
              ) : (
                <>
                  <strong>{organizationName}</strong> has used{" "}
                  <strong>{usageStr}</strong> of its <strong>{limitStr}</strong>{" "}
                  monthly billable-unit cap (<strong>{pct}%</strong>), counting
                  traces, observations, scores, and facet results. Ingestion
                  pauses at 100% until you raise or remove the cap or the cycle
                  resets on <strong>{resetDateStr}</strong>.
                </>
              )}
            </Text>
            <Text className="text-xs leading-5 text-[#666666]">
              Usage reconciles hourly, so up to about an hour of traffic can
              pass the cap before ingestion pauses. To reduce noisy telemetry,
              see{" "}
              <Link
                href={DROP_NON_LLM_SPANS_DOCS_URL}
                className="text-black underline"
              >
                Find and drop non-LLM spans
              </Link>
              .
            </Text>
            <Section className="mb-6 mt-6 text-center">
              <Button
                className={`rounded px-5 py-3 text-center text-xs font-semibold text-white no-underline ${isBlocked ? "bg-[#dc2626]" : "bg-[#000000]"}`}
                href={billingUrl}
              >
                {isBlocked
                  ? "Raise or Remove Monthly Cap"
                  : "Manage Monthly Cap"}
              </Button>
              <Text className="mt-3 text-xs leading-5 text-[#666666]">
                <Link href={usageByProjectUrl} className="text-black underline">
                  See usage by project
                </Link>
              </Text>
            </Section>
            <Hr className="mx-0 my-[24px] w-full border border-solid border-[#eaeaea]" />
            <Text className="text-xs leading-6 text-[#666666]">
              Sent to <span className="text-black">{receiverEmail}</span> as an
              admin, owner, or billing contact of{" "}
              <strong>{organizationName}</strong>.
            </Text>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
};
