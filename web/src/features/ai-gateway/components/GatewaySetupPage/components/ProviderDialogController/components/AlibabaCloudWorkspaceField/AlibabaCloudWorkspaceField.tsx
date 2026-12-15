import type { ChangeEvent } from "react";

import { Input } from "@/src/components/design-system/fields/Input/Input";
import { FieldHeader } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/FieldHeader";
import { isAlibabaCloudWorkspaceId } from "@/src/features/ai-gateway/fns/isAlibabaCloudWorkspaceId";

export type AlibabaCloudWorkspaceFieldProps = {
  value: string;
  required: boolean;
  onChange: (workspaceId: string) => void;
};

/** Optional or region-required Model Studio workspace ID for dedicated endpoints. */
export function AlibabaCloudWorkspaceField({
  value,
  required,
  onChange,
}: AlibabaCloudWorkspaceFieldProps) {
  const isInvalid = value.trim() !== "" && !isAlibabaCloudWorkspaceId(value);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange(event.target.value);
  };

  return (
    <div className="ph-no-capture">
      <FieldHeader
        htmlFor="gateway-alibaba-workspace"
        label={required ? "Workspace ID" : "Workspace ID (optional)"}
        description={
          required
            ? "Required for this region. Requests go to your workspace-dedicated Model Studio endpoint and can't be changed after saving."
            : "Leave blank to use the shared DashScope endpoint, or enter a Model Studio workspace ID for a workspace-dedicated endpoint. It can't be changed after saving."
        }
      />
      <div className="space-y-1">
        <Input
          id="gateway-alibaba-workspace"
          placeholder="llm-xxxxxxxx"
          value={value}
          aria-invalid={isInvalid}
          aria-describedby={
            isInvalid ? "gateway-alibaba-workspace-error" : undefined
          }
          error={isInvalid}
          onChange={handleChange}
        />
        {isInvalid ? (
          <p
            id="gateway-alibaba-workspace-error"
            role="alert"
            className="text-destructive text-sm"
          >
            Use the workspace ID only: lowercase letters, digits and hyphens.
          </p>
        ) : null}
      </div>
    </div>
  );
}
