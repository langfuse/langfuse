import { useState } from "react";
import { Check } from "@langfuse/icons";
import { Controller, type UseFormReturn } from "react-hook-form";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { SwitchInput } from "@/src/components/design-system/SwitchInput/SwitchInput";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import {
  GATEWAY_MCP_AUTH_METHODS,
  GATEWAY_MCP_CAPABILITY_LABELS,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import {
  GATEWAY_MCP_CAPABILITIES,
  GATEWAY_MCP_SERVER_NAME_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getEnabledGatewayMcpCapabilities } from "@/src/features/ai-gateway/fns/getEnabledGatewayMcpCapabilities";
import { toggleGatewayMcpCapability } from "@/src/features/ai-gateway/fns/toggleGatewayMcpCapability";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import type { GatewayMcpServerStatus } from "@/src/features/ai-gateway/types/gatewayMcpServer";

type SectionKey = "server" | "auth" | "capabilities";

const DEFAULT_AUTH_METHOD = GATEWAY_MCP_AUTH_METHODS[0]!;

export type GatewayMcpServerFormFieldsProps = {
  mode: "create" | "edit";
  form: UseFormReturn<GatewayMcpServerFormValues>;
  endpointUrl: string;
  readOnly?: boolean;
  errorMessage: string | null;
};

/**
 * Shared numbered collapsible sections for adding and editing an MCP server.
 * Structured so upcoming authentication methods (API key, OAuth) drop cleanly
 * into section 2 without changing the surrounding form.
 */
export function GatewayMcpServerFormFields({
  mode,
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

  const watchedName = form.watch("name").trim();
  const watchedUrl = form.watch("url").trim();
  const watchedDisabledCapabilities = form.watch("disabledCapabilities");
  const enabledCapabilities = getEnabledGatewayMcpCapabilities(
    watchedDisabledCapabilities,
  );

  const serverSummary =
    [watchedName, watchedUrl].filter((part) => part.length > 0).join(" · ") ||
    "Not configured";
  const capabilitiesSummary =
    enabledCapabilities.length > 0
      ? enabledCapabilities
          .map((capability) => GATEWAY_MCP_CAPABILITY_LABELS[capability])
          .join(", ")
      : "Nothing exposed";

  const toggleSection = (key: SectionKey, nextOpen: boolean) => {
    setOpenSections((current) => ({ ...current, [key]: nextOpen }));
  };

  return (
    <div className="flex flex-col">
      <Stepper
        number={1}
        title="Server"
        size="md"
        open={openSections.server}
        onOpenChange={(nextOpen) => toggleSection("server", nextOpen)}
        headerEnd={
          openSections.server ? undefined : (
            <span
              className="ph-no-capture text-muted-foreground truncate text-xs"
              title={serverSummary}
            >
              {serverSummary}
            </span>
          )
        }
      >
        <div className="flex flex-col gap-4 pt-2">
          <div className="flex flex-col gap-1.5">
            <FormField
              control={form.control}
              name="name"
              label="Name"
              required
              description="URL-safe slug used in the gateway endpoint. Letters, numbers, hyphens, and underscores only (max 32 characters, no __)."
            >
              {({ id, inputDescribedById, error, value, onChange, onBlur }) => (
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
            <p className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
              <span>Gateway endpoint:</span>
              <span className="ph-no-capture inline-flex max-w-full min-w-0">
                <Badge color="filled" size="sm" text={endpointUrl} />
              </span>
            </p>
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

          {mode === "edit" ? (
            <FormField control={form.control} name="status" label="Status">
              {({ id, inputDescribedById, value, onChange, onBlur }) => (
                <SwitchInput
                  id={id}
                  aria-describedby={inputDescribedById}
                  checked={value === "ENABLED"}
                  disabled={readOnly}
                  description={getStatusDescription(value)}
                  onBlur={onBlur}
                  onCheckedChange={(checked) =>
                    onChange(checked ? "ENABLED" : "DISABLED")
                  }
                />
              )}
            </FormField>
          ) : null}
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
        <Controller
          control={form.control}
          name="disabledCapabilities"
          render={({ field }) => {
            const disabledSet = new Set(field.value);
            return (
              <div className="flex flex-col gap-2 pt-2">
                <span className="text-foreground text-sm font-bold">
                  Expose
                </span>
                <div
                  className="flex flex-wrap gap-2"
                  role="group"
                  aria-label="Exposed MCP capabilities"
                >
                  {GATEWAY_MCP_CAPABILITIES.map((capability) => {
                    const isEnabled = !disabledSet.has(capability);
                    const handleToggle = () => {
                      field.onChange(
                        toggleGatewayMcpCapability(field.value, capability),
                      );
                    };
                    return (
                      <Button
                        key={capability}
                        type="button"
                        variant="outline"
                        size="sm"
                        icon={isEnabled ? Check : undefined}
                        text={GATEWAY_MCP_CAPABILITY_LABELS[capability]}
                        aria-pressed={isEnabled}
                        disabled={readOnly}
                        onClick={handleToggle}
                      />
                    );
                  })}
                </div>
                <p className="text-muted-foreground text-xs">
                  Disabled capabilities are dropped from list responses and
                  blocked on call.
                </p>
              </div>
            );
          }}
        />
      </Stepper>

      {errorMessage ? (
        <div className="pt-4">
          <Banner variant="error">{errorMessage}</Banner>
        </div>
      ) : null}
    </div>
  );
}

function getStatusDescription(status: GatewayMcpServerStatus) {
  switch (status) {
    case "ENABLED":
      return "Enabled. The gateway forwards requests to this MCP server.";
    case "DISABLED":
      return "Disabled. Requests to this MCP server are rejected until re-enabled.";
    case "ERROR":
      return "Server is in an error state. Enable to resume forwarding requests.";
  }
}
