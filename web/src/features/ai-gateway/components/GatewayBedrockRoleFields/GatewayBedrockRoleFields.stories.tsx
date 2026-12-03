import { fn } from "storybook/test";
import { GATEWAY_BEDROCK_ROLE_PERMISSION_POLICY } from "@langfuse/shared";

import preview from "@/.storybook/preview";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { GatewayBedrockRoleFields } from "./GatewayBedrockRoleFields";

const CROSS_ACCOUNT_ROLE_ARN =
  "arn:aws:iam::111122223333:role/langfuse-prod-customer-integration";

const SETUP_DESCRIPTION =
  "Let the Langfuse cross-account role assume your role with this external ID, then allow the role to invoke Bedrock models. The external ID belongs to this connection and stays the same when you change the role.";

const meta = preview.meta({ component: GatewayBedrockRoleFields });

export const IamRoleSelected = meta.story({
  args: {
    authMethod: "iam_role",
    onAuthMethodChange: fn(),
    isIamRoleDisabled: false,
    iamRoleDisabledReason: null,
    roleArn: "arn:aws:iam::123456789012:role/langfuse-bedrock-gateway",
    roleArnError: null,
    onRoleArnChange: fn(),
    crossAccountRoleArn: CROSS_ACCOUNT_ROLE_ARN,
    externalId: {
      isSet: true,
      isLoading: false,
      value: "lf-0123456789abcdef0123456789abcdef",
      reveal: fn(),
    },
    permissionPolicy: GATEWAY_BEDROCK_ROLE_PERMISSION_POLICY,
    setupDescription: SETUP_DESCRIPTION,
    children: <Input placeholder="Enter Bedrock API key" />,
  },
});

export const IamRoleUnavailableOnDeployment = meta.story({
  args: {
    authMethod: "api_key",
    onAuthMethodChange: fn(),
    isIamRoleDisabled: true,
    iamRoleDisabledReason:
      "IAM role auth needs a cross-account role on this deployment. Set LANGFUSE_CROSS_ACCOUNT_ROLE_ARN to enable it.",
    roleArn: "",
    roleArnError: null,
    onRoleArnChange: fn(),
    crossAccountRoleArn: null,
    externalId: {
      isSet: false,
      isLoading: false,
      value: undefined,
      reveal: fn(),
    },
    permissionPolicy: GATEWAY_BEDROCK_ROLE_PERMISSION_POLICY,
    setupDescription: SETUP_DESCRIPTION,
    children: <Input placeholder="Enter Bedrock API key" />,
  },
});
