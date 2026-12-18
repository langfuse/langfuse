import type { UseFormReturn } from "react-hook-form";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import { GatewayDialogDescription } from "@/src/features/ai-gateway/components/GatewayDialogDescription/GatewayDialogDescription";
import { GatewayMcpServerFormFields } from "@/src/features/ai-gateway/components/GatewayMcpServerFormFields/GatewayMcpServerFormFields";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";

export type GatewayMcpServerFormDialogProps = {
  formId: string;
  form: UseFormReturn<GatewayMcpServerFormValues>;
  endpointUrl: string;
  oauthCallbackUrl?: string;
  requiresSharedApiKey: boolean;
  requiresOAuthClientSecret: boolean;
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
  requiresOAuthClientSecret,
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
        <GatewayDialogDescription
          text={description}
          link={docsUrl ? { label: "Setup guide", href: docsUrl } : undefined}
        />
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
            requiresOAuthClientSecret={requiresOAuthClientSecret}
            errorMessage={errorMessage}
          />
        </Form>
      </Dialog.Body>
    </>
  );
}
