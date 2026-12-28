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

export type IntegrationExportFailedEmailCopy = {
  /** Sentence-initial, for the subject and preview: "Blob storage export failed for …". */
  subjectLabel: string;
  /** Title Case, for the email heading: "Blob Storage Export Disabled". */
  headingLabel: string;
  /** Mid-sentence, for body prose and log lines: "The scheduled blob storage export …". */
  inlineLabel: string;
};

/** What the export belongs to, named in the email's prose. */
export type IntegrationExportSubjectKind = "project" | "organization";

type IntegrationExportFailedEmailTemplateProps = {
  copy: IntegrationExportFailedEmailCopy;
  subjectKind?: IntegrationExportSubjectKind;
  subjectName: string;
  settingsUrl: string;
  // Set when the export was turned off. The caller words it, because why the
  // export stopped and how to restore it differ per cause.
  disabledMessage?: string;
};

export const IntegrationExportFailedEmailTemplate = ({
  copy,
  subjectKind = "project",
  subjectName,
  settingsUrl,
  disabledMessage,
}: IntegrationExportFailedEmailTemplateProps) => {
  const disabled = disabledMessage !== undefined;
  const preview = disabled
    ? `${copy.subjectLabel} export disabled for ${subjectKind} "${subjectName}"`
    : `${copy.subjectLabel} export failed for ${subjectKind} "${subjectName}"`;
  return (
    <Html>
      <Head />
      <Preview>{preview}</Preview>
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
                {disabled
                  ? `${copy.headingLabel} Export Disabled`
                  : `${copy.headingLabel} Export Failed`}
              </Heading>
              <Text className="text-gray-700 text-sm leading-6">
                {disabled ? (
                  disabledMessage
                ) : (
                  <>
                    The scheduled {copy.inlineLabel} export for {subjectKind}{" "}
                    &quot;
                    {subjectName}&quot; has failed after multiple attempts. It
                    will be retried automatically at the next scheduled export.
                    If the issue persists, review the integration settings to
                    see the error details.
                  </>
                )}
              </Text>
            </Section>

            <Section className="mt-8 text-center">
              <Button
                className="rounded bg-red-600 px-5 py-3 text-center text-xs font-semibold text-white no-underline"
                href={settingsUrl}
              >
                Review Settings
              </Button>
            </Section>

            <Hr className="border border-solid border-[#eaeaea] my-[26px] mx-0 w-full" />

            <Section>
              <Text className="text-[#666666] text-[12px] leading-[24px]">
                This notification was sent to {subjectKind} admins regarding a{" "}
                {disabled ? "disabled" : "failed"} {copy.inlineLabel} export for{" "}
                {subjectKind} &quot;{subjectName}&quot;.
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
};
