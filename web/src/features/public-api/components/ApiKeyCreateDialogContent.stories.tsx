/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import preview from "../../../../.storybook/preview";
import { Dialog } from "@/src/components/ui/dialog";
import { type Session } from "next-auth";
import { SessionProvider } from "next-auth/react";
import { expect, fn, spyOn, userEvent, within } from "storybook/test";

import { ApiKeyCreateDialogContent } from "./ApiKeyCreateDialogContent";

const sessionWithRoleSelection = {
  expires: "2999-01-01T00:00:00.000Z",
  user: null,
  environment: {
    enableExperimentalFeatures: false,
    selfHostedInstancePlan: null,
    apiKeyProjectRoleSelectionEnabled: true,
    apiKeyOrgRoleSelectionEnabled: true,
  },
} as unknown as Session;

const meta = preview.meta({
  component: ApiKeyCreateDialogContent,
  decorators: [
    (Story) => (
      <SessionProvider session={sessionWithRoleSelection}>
        <Dialog open onOpenChange={fn()}>
          <Story />
        </Dialog>
      </SessionProvider>
    ),
  ],
  parameters: {
    layout: "fullscreen",
  },
});

export const Default = meta.story({
  args: {
    type: "form",
    scope: "project",
    onSubmit: fn(),
    isPending: false,
  },
});

export const OrganizationScope = meta.story({
  args: {
    type: "form",
    scope: "organization",
    onSubmit: fn(),
    isPending: false,
  },
});

export const WithoutRoleSelection = meta.story({
  args: {
    type: "form",
    scope: "project",
    onSubmit: fn(),
    isPending: false,
  },
  decorators: [
    (Story) => (
      <SessionProvider session={null}>
        <Dialog open onOpenChange={fn()}>
          <Story />
        </Dialog>
      </SessionProvider>
    ),
  ],
});

const SECRET_KEY = "sk-lf-4d164bc4-3275-43dd-8b18-150e006da4e7";
const PROJECT_ID = "cm1demoproject00000000001";

export const Created = meta.story({
  name: "(Test) Created Masks Secret Key",
  args: {
    type: "detail",
    scope: "project",
    secretKey: SECRET_KEY,
    projectId: PROJECT_ID,
    baseUrl: "https://cloud.langfuse.com",
  },
  play: async ({ canvasElement }) => {
    const body = canvasElement.ownerDocument.body;
    const screen = within(body);
    const writeText = spyOn(
      navigator.clipboard,
      "writeText",
    ).mockResolvedValue();
    try {
      await expect(body.textContent).toContain(
        `LANGFUSE_PUBLIC_KEY="${PROJECT_ID}"`,
      );
      await expect(body.textContent).not.toContain("pk-lf-");
      await expect(body.textContent).not.toContain(SECRET_KEY);

      await userEvent.click(screen.getByRole("button", { name: "Copy key" }));
      await expect(writeText).toHaveBeenLastCalledWith(SECRET_KEY);
      await expect(body.textContent).not.toContain(SECRET_KEY);

      await userEvent.click(
        screen.getAllByRole("button", { name: "Show key" })[0]!,
      );
      await expect(screen.getByText(SECRET_KEY)).toBeVisible();
    } finally {
      writeText.mockRestore();
    }
  },
});

export const CreatedOrganizationKey = meta.story({
  name: "(Test) Created Organization Key Uses Project Id Placeholder",
  args: {
    type: "detail",
    scope: "organization",
    secretKey: SECRET_KEY,
    baseUrl: "https://cloud.langfuse.com",
  },
  play: async ({ canvasElement }) => {
    const body = canvasElement.ownerDocument.body;
    const screen = within(body);
    await expect(body.textContent).toContain(
      'LANGFUSE_PUBLIC_KEY="<your-project-id>"',
    );
    await expect(body.textContent).not.toContain("pk-lf-");
    await expect(
      screen.getByRole("link", { name: "tracing quickstart" }),
    ).toHaveAttribute(
      "href",
      "https://langfuse.com/docs/observability/get-started",
    );

    await userEvent.click(screen.getByRole("tab", { name: "API" }));
    await expect(body.textContent).toContain("# lists all projects");
    await expect(body.textContent).toContain(
      "# requires a project id in the header",
    );
    await expect(body.textContent).toContain(
      "langfuse-project-id: <your-project-id>",
    );

    await userEvent.click(screen.getByRole("tab", { name: "MCP" }));
    await expect(
      await screen.findByRole("tab", { name: "Claude", selected: true }),
    ).toBeInTheDocument();
    await expect(body.textContent).toContain("Authorization: Bearer");
    await expect(body.textContent).not.toContain("Authorization: Basic");
    await expect(screen.getByText("shell")).toBeVisible();

    await expect(body.textContent).toContain("claude mcp add langfuse");
    await selectMcpClient(screen, "Codex");
    await expect(body.textContent).toContain(
      "--bearer-token-env-var LANGFUSE_MCP_TOKEN",
    );
    await expect(body.textContent).toContain(
      "# Codex reads the token on every start, so save it to your shell profile",
    );
    await expect(body.textContent).toContain(
      'echo "export LANGFUSE_MCP_TOKEN=\\"$LANGFUSE_MCP_TOKEN\\"" >> ~/.zshrc',
    );
    await expect(body.textContent).not.toContain(SECRET_KEY);

    await selectMcpClient(screen, "Cursor");
    await expect(
      screen.getByRole("button", { name: "Add to Cursor" }),
    ).toBeInTheDocument();
    await expect(screen.queryByText("shell")).not.toBeInTheDocument();
    // The install link carries the key, so it is built on click and never rendered.
    await expect(body.innerHTML).not.toContain("cursor-deeplink");
    await expect(body.innerHTML).not.toContain(SECRET_KEY);

    await selectMcpClient(screen, "Pi");
    await expect(body.textContent).toContain("pi mcp add langfuse");
  },
});

export const CreatedWithRole = meta.story({
  args: {
    type: "detail",
    scope: "project",
    secretKey: SECRET_KEY,
    projectId: PROJECT_ID,
    baseUrl: "https://cloud.langfuse.com",
    role: "MEMBER",
  },
});

/** selectMcpClient picks an MCP client tab, opening the overflow menu when the tab does not fit. */
async function selectMcpClient(
  screen: ReturnType<typeof within>,
  name: string,
) {
  const tab = screen.queryByRole("tab", { name });
  if (tab) {
    await userEvent.click(tab);
    return;
  }
  await userEvent.click(screen.getByRole("button", { name: "More tabs" }));
  // The open dialog marks the shared popover layer aria-hidden.
  await userEvent.click(
    await screen.findByRole("menuitem", { name, hidden: true }),
  );
}
