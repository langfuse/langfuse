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
          op: "set",
          key: "max_tokens",
          valueType: "number",
          value: "4096",
        },
        {
          id: "r2",
          op: "set",
          key: "service_tier",
          valueType: "string",
          value: "priority",
        },
        {
          id: "r3",
          op: "set",
          key: "store",
          valueType: "boolean",
          value: "true",
        },
        {
          id: "r4",
          op: "set",
          key: "thinking",
          valueType: "json",
          value: '{"type":"enabled","budget_tokens":4000}',
        },
        {
          id: "r5",
          op: "remove",
          key: "reasoning",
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
      timeoutSecondsText: "30",
      retries: 2,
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
        {
          id: "h1",
          op: "set",
          name: "x-team",
          value: "platform",
          secret: false,
          hasStoredSecret: false,
        },
        {
          id: "h2",
          op: "set",
          name: "x-org-secret",
          value: "",
          secret: true,
          hasStoredSecret: true,
        },
        {
          id: "h3",
          op: "remove",
          name: "anthropic-beta",
          value: "",
          secret: false,
          hasStoredSecret: false,
        },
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
          op: "set",
          key: "model",
          valueType: "string",
          value: "gpt-5",
        },
      ],
      headerRules: [
        {
          id: "h1",
          op: "set",
          name: "authorization",
          value: "Bearer x",
          secret: false,
          hasStoredSecret: false,
        },
      ],
      timeoutSecondsText: "900",
    },
    errors: {
      body: 'The "model" parameter cannot be overridden',
      timeoutMs: "Timeout must be between 1 and 600 s",
      headers: "The authorization header cannot be overridden",
    },
    hasOverrides: true,
    defaultOpenSection: "body",
  },
});
