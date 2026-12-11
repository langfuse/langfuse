import { useId } from "react";
import { Check, Copy, Trash2 } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Form } from "@/src/components/design-system/Form/Form";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { GatewayMcpServerFormFields } from "@/src/features/ai-gateway/components/GatewayMcpServerFormFields/GatewayMcpServerFormFields";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import {
  useGatewayMcpServerForm,
  type GatewayMcpServerFormValues,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard";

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
  const formId = useId();
  const { copy, isCopied } = useCopyToClipboard();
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

  const handleCopyEndpoint = async () => {
    try {
      await copy(savedEndpointUrl);
    } catch {
      // Clipboard writes can be rejected when the browser denies permission.
    }
  };

  const handleDiscard = () => {
    form.reset(initialValues);
  };

  const handleSubmit = form.handleSubmit(onSubmit);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="flex max-w-3xl flex-col gap-6">
          <div className="flex flex-col gap-1 rounded-lg border p-4">
            <span className="text-foreground text-sm font-bold">
              Gateway endpoint
            </span>
            <div className="flex min-w-0 items-center gap-1.5">
              <code
                className="ph-no-capture text-foreground min-w-0 truncate font-mono text-xs select-all"
                title={savedEndpointUrl}
              >
                {savedEndpointUrl}
              </code>
              <Tooltip label={isCopied ? "Copied" : "Copy gateway endpoint"}>
                {({ getTriggerProps }) => (
                  <IconButton
                    {...getTriggerProps()}
                    icon={isCopied ? Check : Copy}
                    label={
                      isCopied
                        ? "Copied gateway endpoint"
                        : "Copy gateway endpoint"
                    }
                    variant="toolbar"
                    size="xs"
                    onClick={handleCopyEndpoint}
                  />
                )}
              </Tooltip>
            </div>
            <p className="text-muted-foreground text-xs">
              MCP clients send Streamable HTTP POST requests to this URL with
              your gateway key.
            </p>
          </div>

          <Form
            id={formId}
            density="compact"
            actions={[]}
            onSubmit={handleSubmit}
          >
            <GatewayMcpServerFormFields
              form={form}
              endpointUrl={endpointUrl}
              readOnly={readOnly}
              errorMessage={errorMessage}
            />
          </Form>
        </div>
      </div>

      {!readOnly ? (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-4 py-2.5">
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
            variant="outline"
            text="Discard"
            disabled={!isDirty || isSubmitting}
            onClick={handleDiscard}
          />
          {saveDisabledReason && !isSubmitting ? (
            <DisabledActionTooltip label={saveDisabledReason}>
              <Button
                type="submit"
                form={formId}
                text="Save changes"
                disabled
              />
            </DisabledActionTooltip>
          ) : (
            <Button
              type="submit"
              form={formId}
              text="Save changes"
              loading={isSubmitting}
              disabled={Boolean(saveDisabledReason)}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}
