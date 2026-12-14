import type { UseFormReturn } from "react-hook-form";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { CopyIconButton } from "@/src/components/design-system/CopyIconButton/CopyIconButton";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { GATEWAY_MCP_SERVER_NAME_MAX_LENGTH } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";

const SERVER_SLUG_HINT =
  "URL-safe slug used in the gateway endpoint. Letters, numbers, hyphens, and underscores only (max 32 characters, no __).";

export function McpServerIdentitySection({
  form,
  endpointUrl,
  readOnly,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  endpointUrl: string;
  readOnly: boolean;
}) {
  const hasServerName = form.watch("name").trim().length > 0;

  return (
    <Stepper number={1} title="Server" size="md">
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
              <CopyIconButton
                value={endpointUrl}
                tooltipLabel="Copy endpoint"
              />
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
  );
}
