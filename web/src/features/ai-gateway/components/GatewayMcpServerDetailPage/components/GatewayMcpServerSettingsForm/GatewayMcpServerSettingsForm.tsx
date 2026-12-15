import { useId } from "react";
import { Trash2 } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Form } from "@/src/components/design-system/Form/Form";
import { GatewayMcpServerFormFields } from "@/src/features/ai-gateway/components/GatewayMcpServerFormFields/GatewayMcpServerFormFields";
import type { SharedOAuthConnectionControl } from "@/src/features/ai-gateway/components/GatewayMcpServerFormFields/components/McpServerAuthSection";
import {
  type ExistingGatewayMcpServerAuth,
  useGatewayMcpServerForm,
  type GatewayMcpServerFormValues,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";

export type GatewayMcpServerSettingsFormProps = {
  gatewayBaseUrl: string;
  oauthCallbackUrl?: string;
  initialValues: GatewayMcpServerFormValues;
  existingServer?: ExistingGatewayMcpServerAuth;
  sharedOAuthConnection?: Omit<SharedOAuthConnectionControl, "isFormDirty">;
  readOnly: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  savedNotice: boolean;
  onSubmit: (values: GatewayMcpServerFormValues) => void;
  onRequestDelete?: () => void;
};

export function GatewayMcpServerSettingsForm({
  gatewayBaseUrl,
  oauthCallbackUrl,
  initialValues,
  existingServer,
  sharedOAuthConnection,
  readOnly,
  isSubmitting,
  errorMessage,
  savedNotice,
  onSubmit,
  onRequestDelete,
}: GatewayMcpServerSettingsFormProps) {
  const formId = useId();
  const {
    form,
    endpointUrl,
    submitDisabledReason,
    requiresSharedApiKey,
    willClearUserCredentials,
    willClearSharedOAuth,
    isDirty,
  } = useGatewayMcpServerForm({
    initialValues,
    gatewayBaseUrl,
    existingServer,
  });

  const saveDisabledReason = isDirty
    ? submitDisabledReason
    : "No unsaved changes.";

  const handleDiscard = () => {
    form.reset(initialValues);
  };

  const handleSubmit = form.handleSubmit(onSubmit);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="max-w-3xl">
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
              readOnly={readOnly}
              requiresSharedApiKey={requiresSharedApiKey}
              hasExistingSharedApiKey={existingServer?.hasSharedCredential}
              hasExistingOAuthClientSecret={
                existingServer?.oauthConfig?.hasClientSecret ?? false
              }
              sharedOAuthConnection={
                sharedOAuthConnection
                  ? { ...sharedOAuthConnection, isFormDirty: isDirty }
                  : undefined
              }
              willClearUserCredentials={willClearUserCredentials}
              willClearSharedOAuth={willClearSharedOAuth}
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
