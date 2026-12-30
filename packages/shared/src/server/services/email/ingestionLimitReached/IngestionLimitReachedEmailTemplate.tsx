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

type IngestionLimitReachedEmailTemplateProps = {
  orgName: string;
  /** Null when the limit covers all projects of the organization. */
  projectName: string | null;
  /** Whether the limit can only be changed in organization settings. */
  isManagedByOrg: boolean;
  /** Lowercase interval, e.g. "daily". */
  interval: string;
  limitValue: number;
  /** When the limit resets, formatted for display. */
  resetsAt: string;
  receiverEmail: string;
  link: string;
  emailFromAddress: string;
};

export const IngestionLimitReachedEmailTemplate = ({
  orgName,
  projectName,
  isManagedByOrg,
  interval,
  limitValue,
  resetsAt,
  receiverEmail,
  link,
  emailFromAddress,
}: IngestionLimitReachedEmailTemplateProps) => {
  const units = `${limitValue.toLocaleString("en-US")} billable units`;

  return (
    <Html>
      <Head />
      <Preview>{`${projectName ?? orgName} reached its ${interval} limit of ${units}`}</Preview>
      <Tailwind>
        <Body className="mx-auto my-auto bg-background font-sans">
          <Container className="mx-auto my-10 w-[465px] max-w-[465px] table-fixed rounded border border-solid border-[#eaeaea] p-5 [overflow-wrap:anywhere]">
            <Section className="mt-8">
              <Img
                src="https://static.langfuse.com/langfuse_logo_transactional_email.png"
                width="40"
                height="26"
                alt="Langfuse"
                className="mx-auto my-0 h-[26px] w-[40px] max-w-full"
              />
            </Section>
            <Heading className="mx-0 my-[30px] p-0 text-center text-2xl font-normal text-black">
              Ingestion blocked for <strong>{projectName ?? orgName}</strong>
            </Heading>
            <Text className="text-sm leading-6 text-black">Hello,</Text>
            <Text className="text-sm leading-6 text-black">
              {projectName ? (
                <>
                  The project <strong>{projectName}</strong> in the{" "}
                  <strong>{orgName}</strong> organization
                </>
              ) : (
                <>
                  The organization <strong>{orgName}</strong>
                </>
              )}{" "}
              reached its {interval} limit of <strong>{units}</strong>. Traces,
              observations, and scores sent to{" "}
              {projectName ? "this project" : "any of its projects"} are
              rejected until the limit resets on {resetsAt}.
            </Text>
            <Text className="text-sm leading-6 text-black">
              {projectName && isManagedByOrg
                ? "This limit was set in organization settings. To resume ingestion sooner, an organization owner or admin can raise or remove it there."
                : "To resume ingestion sooner, raise or remove the limit."}
            </Text>
            <Section className="mb-4 mt-8 text-center">
              {/* Note: link always refers to a root langfuse url and is not vulnerable to hyperlink injection attacks */}
              <Button
                className="rounded bg-black px-5 py-3 text-center text-xs font-semibold text-white no-underline"
                href={link}
              >
                View ingestion limits
              </Button>
            </Section>
            <Text className="text-sm leading-6 text-black">
              or copy and paste this URL into your browser:{" "}
              <span className="break-all text-blue-600 no-underline">
                {link}
              </span>
            </Text>
            <Hr className="mx-0 my-[26px] w-full border border-solid border-[#eaeaea]" />
            <Text className="text-xs leading-6 text-[#666666]">
              This email was intended for{" "}
              <span className="text-black">{receiverEmail}</span>. It was sent
              from <span className="text-black">{emailFromAddress}</span>{" "}
              because you are an owner or admin of this{" "}
              {projectName ? "project or its organization" : "organization"}.
            </Text>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
};
