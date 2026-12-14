import { useState } from "react";
import type { UseFormReturn } from "react-hook-form";

import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { MultiSelectTagInput } from "@/src/components/design-system/fields/MultiSelectTagInput/MultiSelectTagInput";
import { GATEWAY_MCP_CAPABILITY_LABELS } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import { GATEWAY_MCP_CAPABILITIES } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getEnabledGatewayMcpCapabilities } from "@/src/features/ai-gateway/fns/getEnabledGatewayMcpCapabilities";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import type { GatewayMcpCapability } from "@/src/features/ai-gateway/types/gatewayMcpServer";

const CAPABILITY_OPTIONS = GATEWAY_MCP_CAPABILITIES.map((capability) => ({
  value: capability,
  label: GATEWAY_MCP_CAPABILITY_LABELS[capability],
}));

export function McpServerCapabilitiesSection({
  form,
  readOnly,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  readOnly: boolean;
}) {
  const [open, setOpen] = useState(true);
  const enabledCapabilities = getEnabledGatewayMcpCapabilities(
    form.watch("disabledCapabilities"),
  );
  const summary =
    enabledCapabilities.length > 0
      ? enabledCapabilities
          .map((capability) => GATEWAY_MCP_CAPABILITY_LABELS[capability])
          .join(", ")
      : "Nothing exposed";

  return (
    <Stepper
      number={3}
      title="Capabilities"
      size="md"
      open={open}
      onOpenChange={setOpen}
      headerEnd={
        open ? undefined : (
          <span
            className="text-muted-foreground truncate text-xs"
            title={summary}
          >
            {summary}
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
  );
}
