import { useId } from "react";
import { ArrowUpRight } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Form } from "@/src/components/design-system/Form/Form";
import { GatewayMcpServerFormFields } from "@/src/features/ai-gateway/components/GatewayMcpServerFormFields/GatewayMcpServerFormFields";
import {
  useGatewayMcpServerForm,
  type GatewayMcpServerFormValues,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";

export type GatewayMcpServerFormDialogProps = {
  gatewayBaseUrl: string;
  oauthCallbackUrl?: string;
  initialValues: GatewayMcpServerFormValues;
  setupNote?: string;
  docsUrl?: string;
  isSubmitting: boolean;
  errorMessage: string | null;
  onCancel: () => void;
  onSubmit: (values: GatewayMcpServerFormValues) => void;
};

/** Create-server form body and footer rendered inside `Dialog`. */
export function GatewayMcpServerFormDialog({
  gatewayBaseUrl,
  oauthCallbackUrl,
  initialValues,
  setupNote,
  docsUrl,
  isSubmitting,
  errorMessage,
  onCancel,
  onSubmit,
}: GatewayMcpServerFormDialogProps) {
  const formId = useId();
  const { form, endpointUrl, submitDisabledReason, requiresSharedApiKey } =
    useGatewayMcpServerForm({
      initialValues,
      gatewayBaseUrl,
    });

  const handleSubmit = form.handleSubmit(onSubmit);
  const isSubmitDisabled = Boolean(submitDisabledReason);

  const submitButton = (
    <Button
      type="submit"
      form={formId}
      variant="primary"
      text="Create server"
      loading={isSubmitting}
      disabled={isSubmitDisabled}
      shouldFill={isSubmitDisabled}
    />
  );

  return (
    <>
      <Dialog.Body separators="top">
        {setupNote || docsUrl ? (
          <TemplateIntro setupNote={setupNote} docsUrl={docsUrl} />
        ) : null}
        <Form
          id={formId}
          density="compact"
          actions={[]}
          onSubmit={handleSubmit}
        >
          <GatewayMcpServerFormFields
            form={form}
            endpointUrl={endpointUrl}
            oauthCallbackUrl={oauthCallbackUrl}
            requiresSharedApiKey={requiresSharedApiKey}
            errorMessage={errorMessage}
          />
        </Form>
      </Dialog.Body>
      <footer className="bg-modal flex shrink-0 flex-col-reverse gap-2 rounded-b-lg border-t p-4 sm:flex-row sm:items-center sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
        <Button
          type="button"
          variant="secondary"
          text="Cancel"
          disabled={isSubmitting}
          onClick={onCancel}
        />
        {submitDisabledReason ? (
          <DisabledActionTooltip label={submitDisabledReason} shouldFill>
            {submitButton}
          </DisabledActionTooltip>
        ) : (
          submitButton
        )}
      </footer>
    </>
  );
}

type TemplateIntroProps = {
  setupNote?: string;
  docsUrl?: string;
};

function TemplateIntro({ setupNote, docsUrl }: TemplateIntroProps) {
  return (
    <p className="text-muted-foreground text-xs leading-relaxed">
      {setupNote ? `${setupNote} ` : null}
      {docsUrl ? (
        <a
          href={docsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-foreground hover:text-foreground/80 focus-visible:ring-ring inline-flex items-center gap-0.5 rounded-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
        >
          <span className="underline underline-offset-2">Setup guide</span>
          <ArrowUpRight size="sm" aria-hidden />
        </a>
      ) : null}
    </p>
  );
}
