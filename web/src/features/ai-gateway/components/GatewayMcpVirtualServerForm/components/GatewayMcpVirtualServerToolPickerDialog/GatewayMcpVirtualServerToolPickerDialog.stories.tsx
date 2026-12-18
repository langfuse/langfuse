import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { Button } from "@/src/components/design-system/Button/Button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import type { GatewayMcpSelectableSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import type { GatewayMcpTool } from "@/src/features/ai-gateway/types/gatewayMcpTool";
import { GatewayMcpVirtualServerToolPickerDialog } from "./GatewayMcpVirtualServerToolPickerDialog";

function makeSource(
  overrides: Partial<GatewayMcpSelectableSourceRow> &
    Pick<GatewayMcpSelectableSourceRow, "id" | "name">,
): GatewayMcpSelectableSourceRow {
  return {
    authType: "NONE",
    hasSharedCredential: false,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    ...overrides,
  };
}

const GITHUB_SERVER = makeSource({
  id: "srv-github",
  name: "github",
  authType: "API_KEY_SHARED",
  hasSharedCredential: true,
});

const NOTION_SERVER = makeSource({
  id: "srv-notion",
  name: "notion",
  authType: "OAUTH_USER",
});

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

const BASE_ARGS = {
  mode: "add" as const,
  server: GITHUB_SERVER,
  tools: SAMPLE_TOOLS,
  isLoadingTools: false,
  toolsError: null,
  initialSelectedTools: ["search_repositories", "list_issues"],
  onConfirm: fn(),
};

const meta = preview.meta({
  component: GatewayMcpVirtualServerToolPickerDialog,
  decorators: [
    (Story) => (
      <DialogController<true>
        initialState={() => true}
        renderDialog={() => <Story />}
      >
        {({ openDialog }) => (
          <Button
            variant="outline"
            text="Open tool picker"
            onClick={() => openDialog(true)}
          />
        )}
      </DialogController>
    ),
  ],
  args: BASE_ARGS,
});

export const AddServerTools = meta.story({ args: BASE_ARGS });

export const EditServerTools = meta.story({
  args: { ...BASE_ARGS, mode: "edit" },
});

export const NeedsAuth = meta.story({
  args: {
    ...BASE_ARGS,
    server: NOTION_SERVER,
    tools: [],
    initialSelectedTools: [],
    userCredential: {
      mode: "oauth",
      hasCredential: false,
      isAuthorizing: false,
      isDeleting: false,
      errorMessage: null,
      onAuthorize: fn(),
      onDelete: fn(),
    },
  },
});
