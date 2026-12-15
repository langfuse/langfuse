import { type ChangeEvent, type ReactNode } from "react";
import { Lock } from "@langfuse/icons";

import { FormCompositeField } from "@/src/components/design-system/FormCompositeField/FormCompositeField";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { RoleAuthSetupInstructions } from "@/src/ee/features/storage-role-auth/components/RoleAuthSetupInstructions";
import { RoleAuthSetupSection } from "@/src/ee/features/storage-role-auth/components/RoleAuthSetupSection";
import type { RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";

export type GatewayBedrockAuthMethod = "api_key" | "iam_role";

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
  const handleMethodChange = (value: string) => {
    onAuthMethodChange(value as GatewayBedrockAuthMethod);
  };

  const handleRoleArnChange = (event: ChangeEvent<HTMLInputElement>) => {
    onRoleArnChange(event.target.value);
  };

  return (
    <div className="flex flex-col gap-4">
      <FormCompositeField
        label="Authentication method"
        description={iamRoleDisabledReason ?? undefined}
      >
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
      </FormCompositeField>

      {authMethod === "api_key" ? (
        children
      ) : (
        <BedrockIamRoleSection
          roleArn={roleArn}
          roleArnError={roleArnError}
          onRoleArnChange={handleRoleArnChange}
          onRoleArnBlur={onRoleArnBlur}
          crossAccountRoleArn={crossAccountRoleArn}
          externalId={externalId}
          permissionPolicy={permissionPolicy}
          setupDescription={setupDescription}
        />
      )}
    </div>
  );
}

type BedrockIamRoleSectionProps = {
  roleArn: string;
  roleArnError?: string | null;
  onRoleArnChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onRoleArnBlur?: () => void;
  crossAccountRoleArn: string | null;
  externalId: RevealableExternalId;
  permissionPolicy: object;
  setupDescription: string;
};

function BedrockIamRoleSection({
  roleArn,
  roleArnError,
  onRoleArnChange,
  onRoleArnBlur,
  crossAccountRoleArn,
  externalId,
  permissionPolicy,
  setupDescription,
}: BedrockIamRoleSectionProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="ph-no-capture">
        <FormField
          label="Role ARN"
          description="Langfuse assumes this role in your AWS account instead of storing credentials."
          error={roleArnError ?? undefined}
        >
          {({ id, inputDescribedById }) => (
            <Input
              id={id}
              value={roleArn}
              onChange={onRoleArnChange}
              onBlur={onRoleArnBlur}
              placeholder="arn:aws:iam::123456789012:role/langfuse-bedrock"
              autoComplete="off"
              data-1p-ignore
              aria-describedby={inputDescribedById}
              aria-invalid={Boolean(roleArnError)}
              error={Boolean(roleArnError)}
            />
          )}
        </FormField>
      </div>

      {crossAccountRoleArn && (
        <RoleAuthSetupSection>
          <RoleAuthSetupInstructions
            crossAccountRoleArn={crossAccountRoleArn}
            externalId={externalId}
            permissionPolicy={permissionPolicy}
            description={setupDescription}
          />
        </RoleAuthSetupSection>
      )}
    </div>
  );
}
