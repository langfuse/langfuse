import { fn } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import { GatewayVirtualModelFormDialog } from "./GatewayVirtualModelFormDialog";
import type { VirtualModelSelectableOption } from "./components/VirtualModelStepCard/VirtualModelStepCard";

const SAMPLE_MODEL_OPTIONS: VirtualModelSelectableOption[] = [
  {
    connectionId: "conn-anthropic",
    connectionName: "Anthropic",
    provider: "ANTHROPIC",
    model: "claude-sonnet-4-5",
  },
  {
    connectionId: "conn-openai",
    connectionName: "OpenAI",
    provider: "OPENAI",
    model: "gpt-5",
  },
  {
    connectionId: "conn-openai",
    connectionName: "OpenAI",
    provider: "OPENAI",
    model: "gpt-4.1",
  },
];

const meta = preview.meta({
  decorators: [withOpenOverlay],
  component: GatewayVirtualModelFormDialog,
  args: {
    modelOptions: SAMPLE_MODEL_OPTIONS,
    isSubmitting: false,
    errorMessage: null,
    onSubmit: fn(),
  },
});

export const WeightedPrimaryWithFallback = meta.story({
  args: {
    mode: "create",
    initialValues: {
      slug: "coding-v2",
      steps: [
        {
          strategy: "weighted",
          targets: [
            {
              connectionId: "conn-anthropic",
              model: "claude-sonnet-4-5",
              weight: 70,
            },
            {
              connectionId: "conn-openai",
              model: "gpt-5",
              weight: 30,
            },
          ],
        },
        {
          strategy: "weighted",
          targets: [
            {
              connectionId: "conn-openai",
              model: "gpt-4.1",
              weight: 100,
            },
          ],
        },
      ],
    },
  },
});

export const EmptyCreate = meta.story({
  args: {
    mode: "create",
    initialValues: {
      slug: "",
      steps: [
        {
          strategy: "weighted",
          targets: [{ connectionId: "", model: "", weight: 100 }],
        },
      ],
    },
  },
});

export const EditWithError = meta.story({
  args: {
    mode: "edit",
    errorMessage: "A virtual model with this slug already exists",
    initialValues: {
      slug: "coding-v2",
      steps: [
        {
          strategy: "weighted",
          targets: [
            {
              connectionId: "conn-openai",
              model: "gpt-5",
              weight: 100,
            },
          ],
        },
      ],
    },
  },
});
