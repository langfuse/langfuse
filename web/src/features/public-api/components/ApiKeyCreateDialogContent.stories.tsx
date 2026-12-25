/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { type ComponentProps, useState } from "react";
import preview from "../../../../.storybook/preview";
import { Dialog } from "@/src/components/ui/dialog";
import { SessionProvider } from "next-auth/react";
import { expect, fn, spyOn, userEvent, waitFor, within } from "storybook/test";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { apiKeyRoleDisabledReason } from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";
import { FUTURE_EXPIRATION_ERROR } from "@/src/features/public-api/constants/apiKeyCreateErrors";
import { ApiKeyCreateDialogContent } from "./ApiKeyCreateDialogContent";

const sessionWithRoleSelection = {
  ...createSession({
    expires: "2999-01-01T00:00:00.000Z",
    environment: {
      apiKeyProjectRoleSelectionEnabled: true,
      apiKeyOrgRoleSelectionEnabled: true,
    },
  }),
  user: null,
  principal: undefined,
  policies: [],
};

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

function ExpirationErrorStory(
  args: ComponentProps<typeof ApiKeyCreateDialogContent>,
) {
  const [expirationError, setExpirationError] = useState<string | null>(
    args.type === "form" ? (args.expirationError ?? null) : null,
  );

  if (args.type !== "form") {
    return <ApiKeyCreateDialogContent {...args} />;
  }

  return (
    <ApiKeyCreateDialogContent
      {...args}
      expirationError={expirationError}
      onClearErrors={() => {
        setExpirationError(null);
        args.onClearErrors?.();
      }}
    />
  );
}

export const ExpirationValidationAndServerErrors = meta.story({
  name: "(Test) Past Custom Expiration Shows Inline Error And Clears Server Error",
  args: {
    type: "form",
    scope: "project",
    onSubmit: fn(),
    onClearErrors: fn(),
    expirationError: FUTURE_EXPIRATION_ERROR,
    isPending: false,
  },
  render: (args) => <ExpirationErrorStory {...args} />,
  play: async ({ args, canvasElement }) => {
    if (args.type !== "form") return;
    const screen = within(canvasElement.ownerDocument.body);

    await waitFor(async () => {
      await expect(screen.getByText(FUTURE_EXPIRATION_ERROR)).toBeVisible();
    });

    await userEvent.type(screen.getByLabelText("Name"), "CI key");
    await expect(args.onClearErrors).toHaveBeenCalled();
    await expect(
      screen.queryByText(FUTURE_EXPIRATION_ERROR),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("combobox", { name: "Expiration" }));
    await userEvent.click(
      await screen.findByRole("option", { name: "Custom date…", hidden: true }),
    );

    const dateInput = screen.getByLabelText("Custom expiration date");
    await userEvent.clear(dateInput);
    await userEvent.type(dateInput, "2020-01-01");

    await userEvent.click(
      screen.getByRole("button", { name: "Create API key" }),
    );

    await expect(args.onSubmit).not.toHaveBeenCalled();
    await waitFor(async () => {
      await expect(screen.getByText(FUTURE_EXPIRATION_ERROR)).toBeVisible();
    });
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

const orgAdminSession = createSession({
  organizations: [{ id: "org-1", role: "ADMIN" }],
});

export const OwnerRoleNeedsOwnerAccess = meta.story({
  name: "(Test) Org Admin Cannot Grant Platform Access",
  args: {
    type: "form",
    scope: "organization",
    onSubmit: fn(),
    isPending: false,
    roleDisabledReason: (role) =>
      apiKeyRoleDisabledReason({
        ctx: orgAdminSession,
        role,
        resource: { orgId: "org-1" },
      }),
  },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body);
    await userEvent.click(screen.getByText("Developer"));
    const owner = await screen.findByRole("option", {
      name: /Platform access/,
      hidden: true,
    });
    await expect(owner).toHaveAttribute("data-disabled");
    await expect(owner).toHaveTextContent("Requires organization owner access");
  },
});

export const LimitedByYourPermissions = meta.story({
  name: "(Test) User Key Shows N Of M Permissions",
  args: {
    type: "form",
    scope: "organization",
    onSubmit: fn(),
    isPending: false,
    permissionLimit: {
      label: "Limited by your permissions",
      isHeld: (permission) => permission.resourceKind === "project",
    },
  },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body);
    await userEvent.click(screen.getByText(/ of \d+ permissions/));
    await waitFor(async () => {
      await expect(
        screen.getAllByRole("dialog", { hidden: true }),
      ).toHaveLength(2);
    });
    const popup = screen.getAllByRole("dialog", { hidden: true })[1]!;
    await expect(popup).toHaveTextContent(/\d+ of \d+ permissions/);
    await expect(popup.querySelector("[aria-disabled]")).not.toBeNull();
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
      screen.getByRole("link", { name: "follow the tracing quickstart" }),
    ).toHaveAttribute(
      "href",
      "https://langfuse.com/docs/observability/get-started",
    );
    await expect(body.textContent).toContain(
      'npx skills add langfuse/skills --skill "langfuse"',
    );

    await selectMcpClient(screen, "Claude");
    await expect(body.textContent).toContain("Authorization: Bearer");
    await expect(body.textContent).not.toContain("Authorization: Basic");

    await expect(body.textContent).toContain("claude mcp add langfuse");
    await selectMcpClient(screen, "Codex");
    await expect(body.textContent).toContain(
      "--bearer-token-env-var LANGFUSE_MCP_TOKEN",
    );
    await expect(body.textContent).toContain(
      "Add the export to your shell profile",
    );
    await expect(body.textContent).not.toContain("# Add");
    await expect(body.textContent).not.toContain(SECRET_KEY);

    await selectMcpClient(screen, "Cursor");
    await expect(
      screen.getByRole("button", { name: "Add to Cursor" }),
    ).toBeInTheDocument();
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
