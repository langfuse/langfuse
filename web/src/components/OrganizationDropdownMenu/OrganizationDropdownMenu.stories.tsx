import { expect, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../.storybook/preview";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { OrganizationDropdownMenu } from "./OrganizationDropdownMenu";

const createOrganizations = (organizations: { id: string; name: string }[]) =>
  createSession({
    organizations: organizations.map((organization) => ({
      ...organization,
      role: "OWNER" as const,
    })),
  }).user.organizations;

const organizations = createOrganizations([
  { id: "org-acme", name: "Acme Inc." },
  { id: "org-globex", name: "Globex Corporation" },
  { id: "org-initech", name: "Initech" },
  {
    id: "org-long-name",
    name: "An organization name that is too long to fit in the menu",
  },
]);

const meta = preview.meta({
  component: OrganizationDropdownMenu,
  args: {
    children: () => null,
    canCreateOrganizations: true,
    getOrgPath: (organizationId) => `/organization/${organizationId}`,
  },
  render: (args) => (
    <OrganizationDropdownMenu {...args}>
      {({ getTriggerProps }) => (
        <button type="button" {...getTriggerProps()}>
          Trigger
        </button>
      )}
    </OrganizationDropdownMenu>
  ),
});

export const Default = meta.story({
  args: {
    state: "loaded",
    organizations,
  },
});

export const Many = meta.story({
  args: {
    state: "loaded",
    organizations: createOrganizations(
      Array.from({ length: 10 }, (_, index) => ({
        id: `org-${index + 1}`,
        name: `Organization ${index + 1}`,
      })),
    ),
  },
});

export const WithoutCreation = meta.story({
  args: {
    state: "loaded",
    organizations,
    canCreateOrganizations: false,
  },
});

export const Loading = meta.story({
  args: {
    state: "loading",
  },
});

export const TestSearch = meta.story({
  name: "(Test) Search organizations",
  args: {
    state: "loaded",
    organizations,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Trigger" }));

    const menu = within(body.getByRole("menu", { name: "Organizations" }));
    const search = await menu.findByRole("searchbox", {
      name: "Search organizations...",
    });
    await expect(search).toHaveFocus();
    await userEvent.type(search, "globex");
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        menu.getByRole("link", { name: /Globex Corporation/ }),
      ).toBeVisible(),
    );
    await expect(
      menu.getByRole("menuitem", { name: "New organization" }),
    ).toBeVisible();
    await userEvent.click(menu.getByRole("button", { name: "Clear search" }));
    await expect(search).toHaveValue("");
    await expect(search).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(menu.getAllByRole("menuitem")[0]).toHaveFocus();
    await userEvent.click(search);
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(body.queryByRole("menu", { name: "Organizations" })).toBeNull(),
    );
  },
});
