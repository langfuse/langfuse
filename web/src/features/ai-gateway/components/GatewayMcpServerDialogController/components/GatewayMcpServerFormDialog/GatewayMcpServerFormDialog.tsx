import { ArrowUpRight } from "@langfuse/icons";
import type { UseFormReturn } from "react-hook-form";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import { GatewayMcpServerFormFields } from "@/src/features/ai-gateway/components/GatewayMcpServerFormFields/GatewayMcpServerFormFields";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";

export type GatewayMcpServerFormDialogProps = {
  formId: string;
  form: UseFormReturn<GatewayMcpServerFormValues>;
  endpointUrl: string;
  oauthCallbackUrl?: string;
  requiresSharedApiKey: boolean;
  description?: string;
  setupNote?: string;
  docsUrl?: string;
  errorMessage: string | null;
  onSubmit: (values: GatewayMcpServerFormValues) => void;
};

/** Create-server form body rendered inside a parent `Dialog` that owns the action footer. */
export function GatewayMcpServerFormDialog({
  formId,
  form,
  endpointUrl,
  oauthCallbackUrl,
  requiresSharedApiKey,
  description,
  setupNote,
  docsUrl,
  errorMessage,
  onSubmit,
}: GatewayMcpServerFormDialogProps) {
  const handleSubmit = form.handleSubmit(onSubmit);

  return (
    <>
      {description || docsUrl ? (
        <HeaderDescription description={description} docsUrl={docsUrl} />
      ) : null}
      <Dialog.Body separators="both">
        {setupNote ? <Banner variant="info">{setupNote}</Banner> : null}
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
    </>
  );
}

type HeaderDescriptionProps = {
  description?: string;
  docsUrl?: string;
};

function HeaderDescription({ description, docsUrl }: HeaderDescriptionProps) {
  return (
    <p className="bg-modal text-muted-foreground relative -mt-3 shrink-0 px-4 pb-3 text-sm">
      {description ? `${description} ` : null}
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
