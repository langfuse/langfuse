import * as DialogPrimitive from "@radix-ui/react-dialog";
import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { GatewayMcpSelectableSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import type { GatewayMcpTool } from "@/src/features/ai-gateway/types/gatewayMcpTool";
import { GatewayMcpVirtualServerToolPickerDialog } from "./GatewayMcpVirtualServerToolPickerDialog";

const SAMPLE_SERVERS: GatewayMcpSelectableSourceRow[] = [
  {
    id: "srv-github",
    name: "github",
    authType: "API_KEY_SHARED",
    hasSharedCredential: true,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    cachedToolCount: 40,
  },
  {
    id: "srv-linear",
    name: "linear",
    authType: "OAUTH_USER",
    hasSharedCredential: false,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    cachedToolCount: null,
  },
  {
    id: "srv-notion",
    name: "notion",
    authType: "OAUTH_USER",
    hasSharedCredential: false,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    cachedToolCount: null,
  },
  {
    id: "srv-context7",
    name: "context7",
    authType: "NONE",
    hasSharedCredential: false,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    cachedToolCount: 2,
  },
  {
    id: "srv-sentry",
    name: "sentry",
    authType: "API_KEY_SHARED",
    hasSharedCredential: true,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    cachedToolCount: 7,
  },
  {
    id: "srv-internal-docs",
    name: "internal-docs",
    authType: "NONE",
    hasSharedCredential: false,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    cachedToolCount: 4,
  },
];

const SAMPLE_TOOLS: GatewayMcpTool[] = [
  {
    name: "search_repositories",
    description:
      "Search GitHub repositories by name, description, README contents, topic or language.",
    type: "read_only",
    parameters: [],
  },
  {
    name: "get_file_contents",
    description: "Get the contents of a file or directory from a repository.",
    type: "read_only",
    parameters: [],
  },
  {
    name: "list_issues",
    description: "List issues with filters for state, labels and assignee.",
    type: "read_only",
    parameters: [],
  },
  {
    name: "create_issue",
    description: "Open a new issue in a repository.",
    type: "write",
    parameters: [],
  },
  {
    name: "delete_branch",
    description: "Permanently delete a branch in a repository.",
    type: "destructive",
    parameters: [],
  },
];

const meta = preview.meta({
  component: GatewayMcpVirtualServerToolPickerDialog,
  decorators: [
    (Story) => (
      <DialogPrimitive.Root open>
        <Story />
      </DialogPrimitive.Root>
    ),
  ],
});

export const AddServerWithSearch = meta.story({
  args: {
    step: "add-server",
    availableServers: SAMPLE_SERVERS,
    isLoadingServers: false,
    onSelectServer: fn(),
  },
});

export const AddServerWithoutSearch = meta.story({
  args: {
    step: "add-server",
    availableServers: SAMPLE_SERVERS.slice(0, 4),
    isLoadingServers: false,
    onSelectServer: fn(),
  },
});

export const ChooseTools = meta.story({
  args: {
    step: "choose-tools",
    server: SAMPLE_SERVERS[0]!,
    canGoBack: true,
    tools: SAMPLE_TOOLS,
    isLoadingTools: false,
    toolsError: null,
    selectedTools: ["search_repositories", "list_issues"],
    onBack: fn(),
    onToggleTool: fn(),
    onSetSelectedTools: fn(),
    onDone: fn(),
  },
});

export const ChooseToolsNeedsAuth = meta.story({
  args: {
    step: "choose-tools",
    server: SAMPLE_SERVERS[2]!,
    canGoBack: true,
    tools: [],
    isLoadingTools: false,
    toolsError: null,
    selectedTools: [],
    userCredential: {
      mode: "oauth",
      hasCredential: false,
      isAuthorizing: false,
      isDeleting: false,
      errorMessage: null,
      onAuthorize: fn(),
      onDelete: fn(),
    },
    onBack: fn(),
    onToggleTool: fn(),
    onSetSelectedTools: fn(),
    onDone: fn(),
  },
});
