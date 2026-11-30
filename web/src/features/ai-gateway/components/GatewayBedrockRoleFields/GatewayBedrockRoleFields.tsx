import { type ChangeEvent, type ReactNode, useId } from "react";
import { Lock } from "@langfuse/icons";

import { Input } from "@/src/components/design-system/Input/Input";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { RoleAuthSetupInstructions } from "@/src/ee/features/storage-role-auth/components/RoleAuthSetupInstructions";
import { RoleAuthSetupSection } from "@/src/ee/features/storage-role-auth/components/RoleAuthSetupSection";
import type { RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";
import type { GatewayBedrockAuthMethod } from "@/src/features/ai-gateway/types/gatewayProvider";

export type GatewayBedrockRoleFieldsProps = {
  authMethod: GatewayBedrockAuthMethod;
  onAuthMethodChange: (method: GatewayBedrockAuthMethod) => void;
  isIamRoleDisabled: boolean;
  iamRoleDisabledReason: string | null;
  roleArn: string;
  roleArnError?: string | null;
  onRoleArnChange: (roleArn: string) => void;
  onRoleArnBlur?: () => void;
  crossAccountRoleArn: string | null;
  externalId: RevealableExternalId;
  permissionPolicy: object;
  setupDescription: string;
  /** Rendered when `authMethod` is `"api_key"`. */
  children: ReactNode;
};

/**
 * Authentication method selector and IAM role inputs shared by AI Gateway
 * Bedrock connections and Bedrock guardrails.
 */
export function GatewayBedrockRoleFields({
  authMethod,
  onAuthMethodChange,
  isIamRoleDisabled,
  iamRoleDisabledReason,
  roleArn,
  roleArnError,
  onRoleArnChange,
  onRoleArnBlur,
  crossAccountRoleArn,
  externalId,
  permissionPolicy,
  setupDescription,
  children,
}: GatewayBedrockRoleFieldsProps) {
  const roleArnId = useId();
  const roleArnErrorId = useId();

  const handleMethodChange = (value: string) => {
    onAuthMethodChange(value as GatewayBedrockAuthMethod);
  };

  const handleRoleArnChange = (event: ChangeEvent<HTMLInputElement>) => {
    onRoleArnChange(event.target.value);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <span className="text-sm leading-none font-bold">
          Authentication method
        </span>
        <Tabs value={authMethod} onValueChange={handleMethodChange}>
          <Tabs.List variant="inset" layout="full" gap="sm" size="md">
            <Tabs.Trigger value="api_key" label="API key" />
            <Tabs.Trigger
              value="iam_role"
              label="IAM role"
              disabled={
                iamRoleDisabledReason
                  ? { disabledReason: iamRoleDisabledReason }
                  : isIamRoleDisabled
              }
              icon={isIamRoleDisabled ? Lock : undefined}
            />
          </Tabs.List>
        </Tabs>
        {iamRoleDisabledReason ? (
          <p className="text-muted-foreground text-xs">
            {iamRoleDisabledReason}
          </p>
        ) : null}
      </div>

      {authMethod === "api_key" ? (
        children
      ) : (
        <div className="flex flex-col gap-4">
          <div className="ph-no-capture flex flex-col gap-1.5">
            <label
              htmlFor={roleArnId}
              className="text-sm leading-none font-bold"
            >
              Role ARN
            </label>
            <p className="text-muted-foreground text-xs">
              Langfuse assumes this role in your AWS account instead of storing
              credentials.
            </p>
            <Input
              id={roleArnId}
              value={roleArn}
              onChange={handleRoleArnChange}
              onBlur={onRoleArnBlur}
              placeholder="arn:aws:iam::123456789012:role/langfuse-bedrock"
              autoComplete="off"
              data-1p-ignore
              aria-describedby={roleArnError ? roleArnErrorId : undefined}
              aria-invalid={Boolean(roleArnError)}
              error={Boolean(roleArnError)}
            />
            {roleArnError ? (
              <p id={roleArnErrorId} className="text-destructive text-sm">
                {roleArnError}
              </p>
            ) : null}
          </div>

          {crossAccountRoleArn ? (
            <RoleAuthSetupSection>
              <RoleAuthSetupInstructions
                crossAccountRoleArn={crossAccountRoleArn}
                externalId={externalId}
                permissionPolicy={permissionPolicy}
                description={setupDescription}
              />
            </RoleAuthSetupSection>
          ) : null}
        </div>
      )}
    </div>
  );
}
