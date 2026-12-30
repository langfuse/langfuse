/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { type ComponentProps, useState } from "react";
import preview from "../../../../.storybook/preview";
import { Dialog } from "@/src/components/ui/dialog";
import { SessionProvider } from "next-auth/react";
import { expect, fn, spyOn, userEvent, waitFor, within } from "storybook/test";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { FUTURE_EXPIRATION_ERROR } from "@/src/features/public-api/constants/apiKeyCreateErrors";
import { type ApiKeyResourceOptions } from "@/src/features/apiKeys/fns/apiKeyResourceOptions";
import { ApiKeyCreateDialogContent } from "./ApiKeyCreateDialogContent";

const session = {
  ...createSession({ expires: "2999-01-01T00:00:00.000Z" }),
  user: null,
  principal: undefined,
  policies: [],
};

const ORG_ID = "cm1demoorg000000000000001";

const resources: ApiKeyResourceOptions = {
  organization: {
    resource: { orgId: ORG_ID },
    label: "Acme (all projects)",
  },
  projects: [
    { resource: { projectId: "project-checkout" }, label: "Checkout" },
    {
      resource: { projectId: "project-search" },
      label: "Search",
      disabledReason: "Requires project admin",
    },
  ],
};

const meta = preview.meta({
  component: ApiKeyCreateDialogContent,
  decorators: [
    (Story) => (
      <SessionProvider session={session}>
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
    resources,
    defaultResource: { orgId: ORG_ID },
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
    resources,
    defaultResource: { orgId: ORG_ID },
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

export const ProjectPreselected = meta.story({
  name: "(Test) Submits The Chosen Project Resource",
  args: {
    type: "form",
    resources,
    defaultResource: { projectId: "project-checkout" },
    onSubmit: fn(),
    isPending: false,
  },
  play: async ({ args, canvasElement }) => {
    if (args.type !== "form") return;
    const screen = within(canvasElement.ownerDocument.body);

    await expect(
      screen.getByRole("combobox", { name: "Resources" }),
    ).toHaveTextContent("Checkout");

    await userEvent.click(screen.getByRole("combobox", { name: "Resources" }));
    await expect(
      await screen.findByRole("option", { name: /Search/, hidden: true }),
    ).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(
      await screen.findByRole("option", {
        name: "Acme (all projects)",
        hidden: true,
      }),
    );

    await userEvent.type(screen.getByLabelText("Name"), "CI key");
    await userEvent.click(
      screen.getByRole("button", { name: "Create API key" }),
    );

    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ resource: { orgId: ORG_ID }, name: "CI key" }),
    );
  },
});

export const DisabledRoleResetsOnResourceSwitch = meta.story({
  name: "(Test) Switching To A Resource That Disables The Role Resets It",
  args: {
    type: "form",
    resources: {
      organization: resources.organization,
      projects: [
        { resource: { projectId: "project-checkout" }, label: "Checkout" },
        { resource: { projectId: "project-billing" }, label: "Billing" },
      ],
    },
    defaultResource: { projectId: "project-checkout" },
    roleDisabledReason: (role, resource) => {
      if (
        role === "ADMIN" &&
        "projectId" in resource &&
        resource.projectId === "project-billing"
      )
        return "Requires project admin";
      return undefined;
    },
    onSubmit: fn(),
    isPending: false,
  },
  play: async ({ args, canvasElement }) => {
    if (args.type !== "form") return;
    const screen = within(canvasElement.ownerDocument.body);

    await userEvent.click(screen.getByText("Developer"));
    await userEvent.click(
      await screen.findByRole("option", {
        name: /Full access/,
        hidden: true,
      }),
    );
    await userEvent.click(screen.getByRole("combobox", { name: "Resources" }));
    await userEvent.click(
      await screen.findByRole("option", { name: "Billing", hidden: true }),
    );

    await userEvent.type(screen.getByLabelText("Name"), "CI key");
    await userEvent.click(
      screen.getByRole("button", { name: "Create API key" }),
    );

    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: { projectId: "project-billing" },
        role: "MEMBER",
      }),
    );
  },
});

export const UserKey = meta.story({
  name: "(Test) Issues A User Key Without Resources",
  args: {
    type: "form",
    resources,
    defaultResource: { projectId: "project-checkout" },
    userKeyOrgId: ORG_ID,
    permissionLimit: {
      label: "Limited by your permissions",
      isHeld: (permission) => permission.resourceKind === "project",
    },
    onSubmit: fn(),
    isPending: false,
  },
  play: async ({ args, canvasElement }) => {
    if (args.type !== "form") return;
    const screen = within(canvasElement.ownerDocument.body);

    await expect(
      screen.getByRole("tab", { name: "My user", selected: true }),
    ).toBeInTheDocument();
    await expect(
      screen.queryByRole("combobox", { name: "Resources" }),
    ).not.toBeInTheDocument();
    await expect(screen.getByText(/ of \d+ permissions/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Name"), "Laptop");
    await userEvent.click(
      screen.getByRole("button", { name: "Create API key" }),
    );
    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        issuedAs: "user",
        resource: { orgId: ORG_ID },
        name: "Laptop",
      }),
    );

    await userEvent.click(screen.getByRole("tab", { name: "Service account" }));
    await expect(
      screen.getByRole("combobox", { name: "Resources" }),
    ).toHaveTextContent("Checkout");
  },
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
