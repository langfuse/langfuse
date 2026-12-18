import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import {
  GatewayMcpVirtualServerForm,
  type GatewayMcpVirtualServerFormProps,
} from "./GatewayMcpVirtualServerForm";

const BASE_ARGS: GatewayMcpVirtualServerFormProps = {
  mode: "create",
  organizationId: "org-1",
  gatewayBaseUrl: "https://gateway.cloud.langfuse.com/v1",
  initialValues: { name: "", instructions: "", sources: [] },
  isSubmitting: false,
  errorMessage: null,
  cancelHref: "/organization/org-1/ai-gateway/mcp?tab=virtual-servers",
  onSubmit: fn(),
};

const meta = preview.meta({
  component: GatewayMcpVirtualServerForm,
  args: BASE_ARGS,
});

export const EmptyCreate = meta.story({ args: BASE_ARGS });

export const WithSelectedTools = meta.story({
  args: {
    ...BASE_ARGS,
    initialValues: {
      name: "support-tools",
      instructions:
        "Use these read-only tools to triage support tickets. Never change issue state.",
      sources: [
        {
          serverId: "srv-github",
          serverName: "github",
          tools: ["search_repositories", "get_file_contents", "list_issues"],
        },
        {
          serverId: "srv-linear",
          serverName: "linear",
          tools: ["list_issues", "get_issue"],
        },
      ],
    },
  },
});

export const EditSettings = meta.story({
  args: {
    ...BASE_ARGS,
    mode: "edit",
    initialValues: {
      name: "support-tools",
      instructions: "Use these read-only tools to triage support tickets.",
      sources: [
        {
          serverId: "srv-linear",
          serverName: "linear",
          tools: ["list_issues", "get_issue"],
        },
      ],
    },
    savedNotice: true,
  },
});
