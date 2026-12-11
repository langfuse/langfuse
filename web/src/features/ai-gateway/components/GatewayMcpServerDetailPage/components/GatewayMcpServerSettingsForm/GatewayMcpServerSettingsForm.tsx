import { Trash2 } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Form } from "@/src/components/design-system/Form/Form";
import { GatewayMcpServerFormFields } from "@/src/features/ai-gateway/components/GatewayMcpServerFormFields/GatewayMcpServerFormFields";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import {
  useGatewayMcpServerForm,
  type GatewayMcpServerFormValues,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";

export type GatewayMcpServerSettingsFormProps = {
  gatewayBaseUrl: string;
  initialValues: GatewayMcpServerFormValues;
  readOnly: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  savedNotice: boolean;
  onSubmit: (values: GatewayMcpServerFormValues) => void;
  onRequestDelete?: () => void;
};

export function GatewayMcpServerSettingsForm({
  gatewayBaseUrl,
  initialValues,
  readOnly,
  isSubmitting,
  errorMessage,
  savedNotice,
  onSubmit,
  onRequestDelete,
}: GatewayMcpServerSettingsFormProps) {
  const { form, endpointUrl, submitDisabledReason, isDirty } =
    useGatewayMcpServerForm({
      initialValues,
      gatewayBaseUrl,
    });

  const savedEndpointUrl = buildGatewayMcpEndpointUrl(
    gatewayBaseUrl,
    initialValues.name,
  );
  const saveDisabledReason = isDirty
    ? submitDisabledReason
    : "No unsaved changes.";

  const handleDiscard = () => {
    form.reset(initialValues);
  };

  const handleSubmit = form.handleSubmit(onSubmit);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="rounded-lg border p-4">
        <Form.CopyInputField
          label="Gateway endpoint"
          description="MCP clients send Streamable HTTP POST requests to this URL with your gateway key."
          value={savedEndpointUrl}
          copyLabel="Copy gateway endpoint"
          noCapture
        />
      </div>

      <Form density="compact" actions={[]} onSubmit={handleSubmit}>
        <GatewayMcpServerFormFields
          mode="edit"
          form={form}
          endpointUrl={endpointUrl}
          readOnly={readOnly}
          errorMessage={errorMessage}
        />

        {!readOnly ? (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
            {onRequestDelete ? (
              <div className="mr-auto">
                <Button
                  type="button"
                  variant="ghost"
                  icon={Trash2}
                  text="Delete server"
                  disabled={isSubmitting}
                  onClick={onRequestDelete}
                />
              </div>
            ) : null}
            {savedNotice && !isDirty ? (
              <span className="text-muted-foreground text-xs">Saved</span>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              text="Discard"
              disabled={!isDirty || isSubmitting}
              onClick={handleDiscard}
            />
            {saveDisabledReason && !isSubmitting ? (
              <DisabledActionTooltip label={saveDisabledReason}>
                <Button type="submit" text="Save changes" disabled />
              </DisabledActionTooltip>
            ) : (
              <Button
                type="submit"
                text="Save changes"
                loading={isSubmitting}
                disabled={Boolean(saveDisabledReason)}
              />
            )}
          </div>
        ) : null}
      </Form>
    </div>
  );
}
