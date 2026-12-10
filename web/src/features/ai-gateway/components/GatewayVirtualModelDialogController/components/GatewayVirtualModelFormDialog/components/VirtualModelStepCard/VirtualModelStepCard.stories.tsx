import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { emptyVirtualModelConfigDraft } from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/emptyVirtualModelConfigDraft";
import { parseVirtualModelConfigDraft } from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/parseVirtualModelConfigDraft";
import {
  VirtualModelStepCard,
  type VirtualModelSelectableOption,
} from "./VirtualModelStepCard";

const SAMPLE_OPTIONS: VirtualModelSelectableOption[] = [
  {
    connectionId: "conn-anthropic",
    connectionName: "Anthropic",
    provider: "ANTHROPIC",
    model: "claude-sonnet-4-6",
    apiFormats: ["anthropic.messages"],
  },
  {
    connectionId: "conn-bedrock",
    connectionName: "Bedrock EU",
    provider: "BEDROCK",
    model: "eu.anthropic.claude-sonnet-4-6",
    apiFormats: ["anthropic.messages"],
  },
];

const meta = preview.meta({
  component: VirtualModelStepCard,
  args: {
    modelOptions: SAMPLE_OPTIONS,
    onChange: fn(),
    onMoveUp: fn(),
    onMoveDown: fn(),
    onRemoveStep: fn(),
  },
});

export const SinglePrimaryTarget = meta.story({
  args: {
    stepIndex: 0,
    totalSteps: 2,
    step: {
      strategy: "weighted",
      targets: [
        {
          connectionId: "conn-anthropic",
          model: "claude-sonnet-4-6",
          weight: 100,
          configDraft: emptyVirtualModelConfigDraft(),
        },
      ],
    },
    targetConfigStates: [
      parseVirtualModelConfigDraft(emptyVirtualModelConfigDraft()),
    ],
  },
});

const bedrockFallbackDraft = {
  ...emptyVirtualModelConfigDraft(),
  dropParamsText: "thinking, output_config",
  removeHeadersText: "anthropic-beta",
};

export const WeightedFallbackWithTargetOverrides = meta.story({
  args: {
    stepIndex: 1,
    totalSteps: 2,
    step: {
      strategy: "weighted",
      targets: [
        {
          connectionId: "conn-anthropic",
          model: "claude-sonnet-4-6",
          weight: 60,
          configDraft: emptyVirtualModelConfigDraft(),
        },
        {
          connectionId: "conn-bedrock",
          model: "eu.anthropic.claude-sonnet-4-6",
          weight: 40,
          configDraft: bedrockFallbackDraft,
        },
      ],
    },
    targetConfigStates: [
      parseVirtualModelConfigDraft(emptyVirtualModelConfigDraft()),
      parseVirtualModelConfigDraft(bedrockFallbackDraft),
    ],
  },
});
