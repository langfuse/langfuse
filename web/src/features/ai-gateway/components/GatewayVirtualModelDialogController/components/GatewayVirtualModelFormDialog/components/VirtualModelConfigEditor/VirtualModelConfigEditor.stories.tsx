import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { emptyVirtualModelConfigDraft } from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/emptyVirtualModelConfigDraft";
import { VirtualModelConfigEditor } from "./VirtualModelConfigEditor";

const meta = preview.meta({
  component: VirtualModelConfigEditor,
  args: {
    onChange: fn(),
    onCollapse: fn(),
  },
});

export const RequestBodyOpen = meta.story({
  args: {
    draft: {
      ...emptyVirtualModelConfigDraft(),
      bodyRules: [
        {
          id: "r1",
          op: "default",
          path: "max_tokens",
          valueType: "number",
          value: "4096",
        },
        {
          id: "r2",
          op: "override",
          path: "output_config.effort",
          valueType: "string",
          value: "medium",
        },
        {
          id: "r3",
          op: "override",
          path: "store",
          valueType: "boolean",
          value: "true",
        },
        {
          id: "r4",
          op: "override",
          path: "thinking",
          valueType: "json",
          value: '{"type":"enabled","budget_tokens":4000}',
        },
        {
          id: "r5",
          op: "remove",
          path: "reasoning",
          valueType: "string",
          value: "",
        },
      ],
    },
    errors: {},
    hasOverrides: true,
    defaultOpenSection: "body",
  },
});

export const RetriesAndTimeoutsOpen = meta.story({
  args: {
    draft: {
      ...emptyVirtualModelConfigDraft(),
      timeoutMsText: "30000",
      ttftTimeoutMsText: "6000",
      retries: 2,
      fallbackOn: ["408", "429", "5xx"],
    },
    errors: {},
    hasOverrides: true,
    defaultOpenSection: "retries",
  },
});

export const HeadersOpen = meta.story({
  args: {
    draft: {
      ...emptyVirtualModelConfigDraft(),
      headerRules: [
        { id: "h1", op: "set", name: "x-team", value: "platform" },
        { id: "h2", op: "remove", name: "anthropic-beta", value: "" },
        { id: "h3", op: "forward", name: "x-tenant-id", value: "" },
      ],
    },
    errors: {},
    hasOverrides: true,
    defaultOpenSection: "headers",
  },
});

export const WithValidationErrors = meta.story({
  args: {
    draft: {
      ...emptyVirtualModelConfigDraft(),
      bodyRules: [
        {
          id: "r1",
          op: "override",
          path: "model",
          valueType: "string",
          value: "gpt-5",
        },
      ],
      headerRules: [
        { id: "h1", op: "set", name: "authorization", value: "Bearer x" },
      ],
      timeoutMsText: "500",
    },
    errors: {
      body: 'The "model" parameter cannot be overridden',
      timeoutMs: "Timeout must be at least 1000 ms",
      headers: "The authorization header cannot be overridden or forwarded",
    },
    hasOverrides: true,
    defaultOpenSection: "body",
  },
});
