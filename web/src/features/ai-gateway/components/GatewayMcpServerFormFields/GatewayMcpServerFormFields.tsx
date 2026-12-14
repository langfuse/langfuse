import type { UseFormReturn } from "react-hook-form";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import { McpServerAuthSection } from "./components/McpServerAuthSection";
import { McpServerCapabilitiesSection } from "./components/McpServerCapabilitiesSection";
import { McpServerIdentitySection } from "./components/McpServerIdentitySection";

export type GatewayMcpServerFormFieldsProps = {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  endpointUrl: string;
  readOnly?: boolean;
  requiresSharedApiKey?: boolean;
  hasExistingSharedApiKey?: boolean;
  willClearUserCredentials?: boolean;
  errorMessage: string | null;
};

/** Shared numbered collapsible sections for adding and editing an MCP server. */
export function GatewayMcpServerFormFields({
  form,
  endpointUrl,
  readOnly = false,
  requiresSharedApiKey = true,
  hasExistingSharedApiKey = false,
  willClearUserCredentials = false,
  errorMessage,
}: GatewayMcpServerFormFieldsProps) {
  return (
    <div className="flex flex-col">
      <McpServerIdentitySection
        form={form}
        endpointUrl={endpointUrl}
        readOnly={readOnly}
      />

      <McpServerAuthSection
        form={form}
        readOnly={readOnly}
        requiresSharedApiKey={requiresSharedApiKey}
        hasExistingSharedApiKey={hasExistingSharedApiKey}
        willClearUserCredentials={willClearUserCredentials}
      />

      <McpServerCapabilitiesSection form={form} readOnly={readOnly} />

      {errorMessage ? (
        <div className="pt-4">
          <Banner variant="error">{errorMessage}</Banner>
        </div>
      ) : null}
    </div>
  );
}
