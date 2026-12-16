import { useId } from "react";

import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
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
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (values: GatewayMcpServerFormValues) => void;
};

export function GatewayMcpServerFormDialog({
  gatewayBaseUrl,
  oauthCallbackUrl,
  initialValues,
  isSubmitting,
  errorMessage,
  onSubmit,
}: GatewayMcpServerFormDialogProps) {
  const formId = useId();
  const {
    form,
    endpointUrl,
    submitDisabledReason,
    requiresSharedApiKey,
    requiresOAuthClientSecret,
  } = useGatewayMcpServerForm({
    initialValues,
    gatewayBaseUrl,
  });

  const handleSubmit = form.handleSubmit(onSubmit);

  return (
    <Dialog
      title="Add MCP server"
      description="Connect a remote Streamable HTTP MCP server through the AI Gateway."
      size="lg"
      noCapture
      actions={[
        {
          label: "Create server",
          type: "submit",
          form: formId,
          loading: isSubmitting,
          disabled: Boolean(submitDisabledReason),
          disabledReason: submitDisabledReason,
        },
      ]}
    >
      <Dialog.Body>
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
    </Dialog>
  );
}
