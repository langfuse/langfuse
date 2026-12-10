import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { emptyVirtualModelConfigDraft } from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/emptyVirtualModelConfigDraft";
import { VirtualModelConfigEditor } from "./VirtualModelConfigEditor";

const meta = preview.meta({
  component: VirtualModelConfigEditor,
  args: {
    onChange: fn(),
  },
});

export const CollapsedEmpty = meta.story({
  args: {
    title: "Request configuration",
    description:
      "Default parameters, timeouts, retries, and headers applied to every target unless overridden.",
    draft: emptyVirtualModelConfigDraft(),
    errors: {},
    configuredCount: 0,
    defaultExpanded: false,
  },
});

export const ExpandedWithValues = meta.story({
  args: {
    title: "Request configuration",
    description:
      "Default parameters, timeouts, retries, and headers applied to every target unless overridden.",
    draft: {
      defaultParamsText: JSON.stringify({ max_tokens: 8192 }, null, 2),
      overrideParamsText: JSON.stringify(
        { output_config: { effort: "medium" } },
        null,
        2,
      ),
      dropParamsText: "thinking, tools[*].function.strict",
      timeoutMsText: "30000",
      ttftTimeoutMsText: "6000",
      retriesText: "1",
      fallbackStatusCodesText: "408, 429, 500, 502, 503, 529",
      setHeaders: [
        {
          id: "h-1",
          name: "anthropic-beta",
          value: "context-1m-2025-08-07",
        },
      ],
      removeHeadersText: "",
      forwardHeadersText: "x-tenant-id",
    },
    errors: {},
    configuredCount: 9,
    defaultExpanded: true,
  },
});

export const WithValidationErrors = meta.story({
  args: {
    title: "Target overrides",
    description:
      "Overrides virtual model defaults for this specific model target.",
    draft: {
      ...emptyVirtualModelConfigDraft(),
      defaultParamsText: '{"model": "gpt-5"}',
      overrideParamsText: "{invalid",
      dropParamsText: "stream",
      timeoutMsText: "500",
      setHeaders: [{ id: "h-1", name: "authorization", value: "Bearer x" }],
    },
    errors: {
      defaultParams: 'The "model" parameter cannot be overridden',
      overrideParams: "Must be valid JSON",
      dropParams: 'The "stream" parameter cannot be dropped',
      timeoutMs: "Timeout must be at least 1000 ms",
      setHeaders: "The authorization header cannot be overridden or forwarded",
    },
    configuredCount: 5,
    defaultExpanded: true,
  },
});
