import { useState } from "react";
import { Check, Copy } from "@langfuse/icons";
import type { UseFormReturn } from "react-hook-form";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { MultiSelectTagInput } from "@/src/components/design-system/fields/MultiSelectTagInput/MultiSelectTagInput";
import {
  GATEWAY_MCP_AUTH_METHODS,
  GATEWAY_MCP_CAPABILITY_LABELS,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import {
  GATEWAY_MCP_CAPABILITIES,
  GATEWAY_MCP_SERVER_NAME_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getEnabledGatewayMcpCapabilities } from "@/src/features/ai-gateway/fns/getEnabledGatewayMcpCapabilities";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import type { GatewayMcpCapability } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard";

type SectionKey = "server" | "auth" | "capabilities";

const DEFAULT_AUTH_METHOD = GATEWAY_MCP_AUTH_METHODS[0]!;
const SERVER_SLUG_HINT =
  "URL-safe slug used in the gateway endpoint. Letters, numbers, hyphens, and underscores only (max 32 characters, no __).";
const CAPABILITY_OPTIONS = GATEWAY_MCP_CAPABILITIES.map((capability) => ({
  value: capability,
  label: GATEWAY_MCP_CAPABILITY_LABELS[capability],
}));

export type GatewayMcpServerFormFieldsProps = {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  endpointUrl: string;
  readOnly?: boolean;
  errorMessage: string | null;
};

/** Shared numbered collapsible sections for adding and editing an MCP server. */
export function GatewayMcpServerFormFields({
  form,
  endpointUrl,
  readOnly = false,
  errorMessage,
}: GatewayMcpServerFormFieldsProps) {
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>(
    {
      server: true,
      auth: true,
      capabilities: true,
    },
  );

  const { copy, isCopied } = useCopyToClipboard();
  const watchedName = form.watch("name");
  const hasServerName = watchedName.trim().length > 0;
  const watchedDisabledCapabilities = form.watch("disabledCapabilities");
  const enabledCapabilities = getEnabledGatewayMcpCapabilities(
    watchedDisabledCapabilities,
  );

  const capabilitiesSummary =
    enabledCapabilities.length > 0
      ? enabledCapabilities
          .map((capability) => GATEWAY_MCP_CAPABILITY_LABELS[capability])
          .join(", ")
      : "Nothing exposed";

  const toggleSection = (key: SectionKey, nextOpen: boolean) => {
    setOpenSections((current) => ({ ...current, [key]: nextOpen }));
  };

  const handleCopyEndpoint = async () => {
    try {
      await copy(endpointUrl);
    } catch {
      // Clipboard writes can be rejected when the browser denies permission.
    }
  };

  return (
    <div className="flex flex-col">
      <Stepper
        number={1}
        title="Server"
        size="md"
        open={openSections.server}
        onOpenChange={(nextOpen) => toggleSection("server", nextOpen)}
      >
        <div className="flex flex-col gap-4 pt-2">
          <div className="flex flex-col gap-1.5">
            <CustomTooltip
              content={<div className="max-w-xs">{SERVER_SLUG_HINT}</div>}
            >
              {({ getTriggerProps }) => (
                <FormField
                  control={form.control}
                  name="name"
                  label="Name"
                  required
                  registerLabelTooltip={getTriggerProps}
                >
                  {({
                    id,
                    inputDescribedById,
                    error,
                    value,
                    onChange,
                    onBlur,
                  }) => (
                    <Input
                      id={id}
                      aria-describedby={inputDescribedById}
                      aria-invalid={Boolean(error)}
                      placeholder="github"
                      maxLength={GATEWAY_MCP_SERVER_NAME_MAX_LENGTH}
                      value={value}
                      onChange={(event) => onChange(event.target.value)}
                      onBlur={onBlur}
                      disabled={readOnly}
                      error={Boolean(error)}
                      noCapture
                    />
                  )}
                </FormField>
              )}
            </CustomTooltip>
            <div className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
              <span>Gateway endpoint:</span>
              <span className="ph-no-capture inline-flex max-w-full min-w-0">
                <Badge color="filled" size="sm" text={endpointUrl} />
              </span>
              {hasServerName ? (
                <Tooltip label={isCopied ? "Copied" : "Copy endpoint"}>
                  {({ getTriggerProps }) => (
                    <IconButton
                      {...getTriggerProps()}
                      icon={isCopied ? Check : Copy}
                      label={isCopied ? "Copied endpoint" : "Copy endpoint"}
                      variant="toolbar"
                      size="sm"
                      onClick={handleCopyEndpoint}
                    />
                  )}
                </Tooltip>
              ) : null}
            </div>
          </div>

          <FormField
            control={form.control}
            name="url"
            label="Server URL"
            required
            description="Remote Streamable HTTP MCP endpoint the gateway forwards to."
          >
            {({ id, inputDescribedById, error, value, onChange, onBlur }) => (
              <Input
                id={id}
                aria-describedby={inputDescribedById}
                aria-invalid={Boolean(error)}
                placeholder="https://mcp.example.com/mcp"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                onBlur={onBlur}
                disabled={readOnly}
                error={Boolean(error)}
                noCapture
              />
            )}
          </FormField>
        </div>
      </Stepper>

      <Stepper
        number={2}
        title="Authentication"
        size="md"
        open={openSections.auth}
        onOpenChange={(nextOpen) => toggleSection("auth", nextOpen)}
        headerEnd={
          openSections.auth ? undefined : (
            <span
              className="text-muted-foreground truncate text-xs"
              title={DEFAULT_AUTH_METHOD.label}
            >
              {DEFAULT_AUTH_METHOD.label}
            </span>
          )
        }
      >
        <div className="flex flex-col gap-2 pt-2">
          <span className="text-foreground text-sm font-bold">Method</span>
          <Tabs
            value={DEFAULT_AUTH_METHOD.value}
            activationMode="manual"
            onValueChange={() => undefined}
          >
            <Tabs.List
              variant="inset"
              size="md"
              aria-label="Authentication method"
            >
              {GATEWAY_MCP_AUTH_METHODS.map((method) => (
                <Tabs.Trigger
                  key={method.value}
                  value={method.value}
                  label={method.label}
                  disabled={readOnly}
                />
              ))}
            </Tabs.List>
          </Tabs>
          <p className="text-muted-foreground text-xs">
            {DEFAULT_AUTH_METHOD.description}
          </p>
        </div>
      </Stepper>

      <Stepper
        number={3}
        title="Capabilities"
        size="md"
        open={openSections.capabilities}
        onOpenChange={(nextOpen) => toggleSection("capabilities", nextOpen)}
        headerEnd={
          openSections.capabilities ? undefined : (
            <span
              className="text-muted-foreground truncate text-xs"
              title={capabilitiesSummary}
            >
              {capabilitiesSummary}
            </span>
          )
        }
      >
        <div className="pt-2">
          <FormField
            control={form.control}
            name="disabledCapabilities"
            label="Expose"
            description="Disabled capabilities are dropped from list responses and blocked on call."
          >
            {({ id, inputDescribedById, error, value, onChange }) => {
              const enabledValue = getEnabledGatewayMcpCapabilities(value);
              const handleEnabledChange = (enabled: GatewayMcpCapability[]) => {
                const enabledSet = new Set(enabled);
                onChange(
                  GATEWAY_MCP_CAPABILITIES.filter(
                    (capability) => !enabledSet.has(capability),
                  ),
                );
              };

              return (
                <MultiSelectTagInput<GatewayMcpCapability>
                  id={id}
                  aria-describedby={inputDescribedById}
                  aria-invalid={Boolean(error)}
                  value={enabledValue}
                  options={CAPABILITY_OPTIONS}
                  onValueChange={handleEnabledChange}
                  placeholder="Select capabilities"
                  searchPlaceholder="Search capabilities"
                  emptyMessage="No capabilities found."
                  selectAllLabel="Select all"
                  disabled={readOnly}
                  error={Boolean(error)}
                />
              );
            }}
          </FormField>
        </div>
      </Stepper>

      {errorMessage ? (
        <div className="pt-4">
          <Banner variant="error">{errorMessage}</Banner>
        </div>
      ) : null}
    </div>
  );
}
