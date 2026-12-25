import { Check, Copy, PlusIcon, Settings } from "@langfuse/icons";
import { type ComponentProps, useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { DropdownMenu } from "./DropdownMenu";

const items: ComponentProps<typeof DropdownMenu>["items"] = [
  {
    type: "item",
    id: "view-item",
    title: "View item",
    href: "/items/example",
    secondaryAction: {
      ariaLabel: "Configure item",
      href: "/items/example/settings",
      icon: Settings,
    },
  },
];

const meta = preview.meta({
  component: DropdownMenu,
  args: {
    children: () => null,
    items,
    title: "Actions",
  },
  render: (args) => (
    <DropdownMenu {...args}>
      {({ getTriggerProps }) => (
        <button type="button" {...getTriggerProps()}>
          Open menu
        </button>
      )}
    </DropdownMenu>
  ),
});

export const Default = meta.story({});

export const Internal = meta.story({
  args: {
    title: undefined,
    ariaLabel: "Session actions",
    internal: true,
  },
});

export const WithHeaderAction = meta.story({
  args: {
    title: "Projects",
    headerAction: {
      text: "New",
      tooltip: "New project",
      href: "/projects/new",
      icon: PlusIcon,
    },
    search: { placeholder: "Search projects..." },
  },
});

export const TestHeaderActionKeyboard = meta.story({
  name: "(Test) Header action keyboard navigation",
  args: WithHeaderAction.input.args,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Open menu" }));
    // FloatingFocusManager moves focus after paint, so the field is not focused
    // on the same turn the menu opens.
    await waitFor(() =>
      expect(
        body.getByRole("searchbox", { name: "Search projects..." }),
      ).toHaveFocus(),
    );

    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{ArrowUp}");
    const headerAction = body.getByRole("menuitem", { name: "New project" });
    await waitFor(() => expect(headerAction).toHaveFocus());
    await expect(headerAction).toHaveAttribute("href", "/projects/new");

    const onNavigate = fn((event: MouseEvent) => event.preventDefault());
    headerAction.addEventListener("click", onNavigate);
    await userEvent.keyboard("{Enter}");
    await expect(onNavigate).toHaveBeenCalledOnce();
    await expect(body.queryByRole("menu", { name: "Projects" })).toBeNull();
  },
});

export const ManyItems = meta.story({
  args: {
    items: Array.from({ length: 20 }, (_, index) => ({
      type: "item" as const,
      id: `item-${index + 1}`,
      title: `Item ${index + 1}`,
      onClick: fn(),
    })),
  },
});

export const TestSearchBehavior = meta.story({
  name: "(Test) Search behavior",
  args: {
    search: { placeholder: "Search items" },
    items: [
      {
        type: "item",
        id: "default",
        title: "Create report",
        onClick: fn(),
      },
      {
        type: "item",
        id: "hidden",
        title: "Create config",
        searchBehavior: "hide",
        onClick: fn(),
      },
      {
        type: "item",
        id: "always-show",
        title: "Help",
        searchBehavior: "always-show",
        onClick: fn(),
      },
      {
        type: "item",
        id: "no-results",
        title: "Add item",
        searchBehavior: "show-when-no-results",
        onClick: fn(),
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Open menu" }));
    await userEvent.type(
      body.getByRole("searchbox", { name: "Search items" }),
      "   ",
    );
    await expect(
      body.getByRole("menuitem", { name: "Create config" }),
    ).toBeVisible();
    await expect(
      body.getByRole("menuitem", { name: "Add item" }),
    ).toBeVisible();

    await userEvent.clear(
      body.getByRole("searchbox", { name: "Search items" }),
    );
    await userEvent.type(
      body.getByRole("searchbox", { name: "Search items" }),
      "create",
    );

    await expect(
      body.getByRole("menuitem", { name: "Create report" }),
    ).toBeVisible();
    await expect(
      body.queryByRole("menuitem", { name: "Create config" }),
    ).toBeNull();
    await expect(body.getByRole("menuitem", { name: "Help" })).toBeVisible();
    await expect(body.queryByRole("menuitem", { name: "Add item" })).toBeNull();

    const search = body.getByRole("searchbox", { name: "Search items" });
    await userEvent.clear(search);
    await userEvent.type(search, "missing");

    await expect(
      body.queryByRole("menuitem", { name: "Create report" }),
    ).toBeNull();
    await expect(
      body.getByRole("menuitem", { name: "Add item" }),
    ).toBeVisible();
  },
});

const getMenuActions = async (canvasElement: HTMLElement) => {
  const canvas = within(canvasElement);
  const body = within(canvasElement.ownerDocument.body);
  const trigger = canvas.getByRole("button", { name: "Open menu" });
  await userEvent.click(trigger);

  const menu = await body.findByRole("menu", { name: "Actions" });
  const menuItem = body.getByRole("menuitem", { name: /View item/ });
  const primaryAction = body.getByRole("link", { name: "View item" });
  const secondaryAction = body.getByRole("link", {
    name: "Configure item",
  });

  return { menu, menuItem, primaryAction, secondaryAction, trigger };
};

export const TestTriggerAndItems = meta.story({
  name: "(Test) Trigger and items",
  play: async ({ canvasElement }) => {
    const { menu, primaryAction, trigger } =
      await getMenuActions(canvasElement);

    await waitFor(() => expect(menu).toBeVisible());
    await expect(primaryAction).toHaveAttribute("href", "/items/example");
    await expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");

    await waitFor(() => {
      const menuRect = menu.getBoundingClientRect();
      const triggerRect = trigger.getBoundingClientRect();

      expect(menuRect.left).toBeLessThan(triggerRect.right);
      expect(menuRect.right).toBeGreaterThan(triggerRect.left);
      expect(menuRect.top).toBeGreaterThan(triggerRect.bottom);
    });
  },
});

export const TestSecondaryActionLayout = meta.story({
  name: "(Test) Secondary action layout",
  play: async ({ canvasElement }) => {
    const { menuItem, secondaryAction } = await getMenuActions(canvasElement);

    await expect(menuItem).toContainElement(secondaryAction);

    const menuItemRect = menuItem.getBoundingClientRect();
    const secondaryActionRect = secondaryAction.getBoundingClientRect();
    const centerDifference = Math.abs(
      menuItemRect.top +
        menuItemRect.height / 2 -
        (secondaryActionRect.top + secondaryActionRect.height / 2),
    );
    await expect(centerDifference).toBeLessThanOrEqual(1);

    await userEvent.hover(secondaryAction);
    await waitFor(() => expect(menuItem).toHaveAttribute("data-active"));
  },
});

export const TestActionsRemainIndependent = meta.story({
  name: "(Test) Actions remain independent",
  play: async ({ canvasElement }) => {
    const { primaryAction, secondaryAction } =
      await getMenuActions(canvasElement);
    const onPrimaryClick = fn((event: MouseEvent) => event.preventDefault());
    const onSecondaryClick = fn((event: MouseEvent) => event.preventDefault());
    primaryAction.addEventListener("click", onPrimaryClick);
    secondaryAction.addEventListener("click", onSecondaryClick);

    await userEvent.click(secondaryAction);

    await expect(onSecondaryClick).toHaveBeenCalledOnce();
    await expect(onPrimaryClick).not.toHaveBeenCalled();
  },
});

export const TestKeyboardActivation = meta.story({
  name: "(Test) Keyboard activation",
  play: async ({ canvasElement }) => {
    const firstOpen = await getMenuActions(canvasElement);
    const onPrimaryClick = fn((event: MouseEvent) => event.preventDefault());
    firstOpen.primaryAction.addEventListener("click", onPrimaryClick);

    firstOpen.menuItem.focus();
    await expect(firstOpen.menuItem).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    const secondOpen = await getMenuActions(canvasElement);
    secondOpen.primaryAction.addEventListener("click", onPrimaryClick);
    secondOpen.menuItem.focus();
    await expect(secondOpen.menuItem).toHaveFocus();
    await userEvent.keyboard(" ");

    await expect(onPrimaryClick).toHaveBeenCalledTimes(2);
  },
});

const onPrimaryAction = fn();
const onSecondaryAction = fn();

export const TestClickActions = meta.story({
  name: "(Test) Click actions",
  args: {
    items: [
      {
        type: "item",
        id: "action",
        title: "Run action",
        onClick: onPrimaryAction,
        secondaryAction: {
          ariaLabel: "Run secondary action",
          icon: Settings,
          onClick: onSecondaryAction,
        },
      },
    ],
  },
  play: async ({ canvasElement }) => {
    onPrimaryAction.mockClear();
    onSecondaryAction.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Open menu" });

    await userEvent.click(trigger);
    await userEvent.click(
      body.getByRole("button", { name: "Run secondary action" }),
    );
    await expect(onSecondaryAction).toHaveBeenCalledOnce();
    await expect(onPrimaryAction).not.toHaveBeenCalled();

    await userEvent.click(trigger);
    await userEvent.click(body.getByRole("button", { name: "Run action" }));
    await expect(onPrimaryAction).toHaveBeenCalledOnce();
    await expect(body.queryByRole("menu", { name: "Actions" })).toBeNull();
  },
});

const onDisabledAction = fn();
const onHostKeyDown = fn();

export const TestDisabledAction = meta.story({
  name: "(Test) Disabled action",
  args: {
    items: [
      {
        type: "item",
        id: "disabled",
        title: "Edit",
        disabled: { reason: "You don't have permission to edit this item." },
        onClick: onDisabledAction,
      },
    ],
  },
  decorators: [
    (Story) => (
      // A host that acts on keys, like a selectable row holding the menu.
      <div role="presentation" onKeyDown={onHostKeyDown}>
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    onDisabledAction.mockClear();
    onHostKeyDown.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Open menu" }));
    const menuItem = await body.findByRole("menuitem", { name: "Edit" });
    await expect(menuItem).toHaveAttribute("aria-disabled", "true");
    await expect(menuItem).toHaveAttribute(
      "title",
      "You don't have permission to edit this item.",
    );
    await expect(within(menuItem).getByText("Edit")).toHaveAttribute(
      "title",
      "You don't have permission to edit this item.",
    );

    await userEvent.click(body.getByRole("button", { name: "Edit" }));
    await expect(onDisabledAction).not.toHaveBeenCalled();

    menuItem.focus();
    await userEvent.keyboard("{Enter}");
    await expect(onHostKeyDown).not.toHaveBeenCalled();
    await expect(onDisabledAction).not.toHaveBeenCalled();
  },
});

export const TestDisabledLink = meta.story({
  name: "(Test) Disabled link",
  args: {
    items: [
      {
        type: "item",
        id: "disabled-link",
        title: "View item",
        disabled: { reason: "You don't have permission to view this item." },
        href: "/items/example",
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Open menu" }));
    const link = await body.findByRole("link", { name: "View item" });
    await expect(link).toHaveAttribute("aria-disabled", "true");
    await expect(link).toHaveAttribute("tabindex", "-1");
  },
});

const onCheckboxChange = fn();
const onNestedAction = fn();

export const TestCheckboxAndSubmenu = meta.story({
  name: "(Test) Checkbox and submenu",
  args: {
    items: [
      {
        type: "checkbox",
        id: "include-output",
        title: "Include output",
        checked: false,
        onCheckedChange: onCheckboxChange,
      },
      {
        type: "submenu",
        id: "destinations",
        title: "Destinations",
        search: { placeholder: "Search destinations…" },
        items: [
          {
            type: "item",
            id: "dataset",
            title: "Dataset",
            onClick: onNestedAction,
          },
          {
            type: "item",
            id: "playground",
            title: "Playground",
            onClick: fn(),
          },
        ],
      },
      {
        type: "submenu",
        id: "unavailable",
        title: "Unavailable",
        disabled: { reason: "This submenu is unavailable." },
        items: [
          {
            type: "item",
            id: "hidden-item",
            title: "Hidden item",
            onClick: fn(),
          },
        ],
      },
    ],
  },
  play: async ({ canvasElement }) => {
    onCheckboxChange.mockClear();
    onNestedAction.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    const trigger = canvas.getByRole("button", { name: "Open menu" });
    trigger.focus();
    await userEvent.keyboard("{ArrowDown}");
    const menu = await body.findByRole("menu", { name: "Actions" });
    const checkbox = body.getByRole("menuitemcheckbox", {
      name: "Include output",
    });
    await waitFor(() => expect(checkbox).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await expect(onCheckboxChange).toHaveBeenCalledWith(true);
    await userEvent.keyboard("{ArrowDown}");
    await expect(
      body.getByRole("menuitem", { name: "Destinations" }),
    ).toHaveFocus();
    // The menu fades in while keyboard navigation continues. Visibility is
    // opacity, so this can fail until the enter animation leaves 0.
    await waitFor(() => expect(menu).toBeVisible());

    await userEvent.hover(body.getByRole("menuitem", { name: "Destinations" }));
    const submenu = await body.findByRole("menu", { name: "Destinations" });
    await waitFor(() => expect(submenu).toBeVisible());
    await userEvent.type(
      body.getByRole("searchbox", { name: "Search destinations…" }),
      "data",
    );
    await userEvent.keyboard("{ArrowUp}");
    await expect(body.getByRole("menuitem", { name: "Dataset" })).toHaveFocus();
    await userEvent.click(body.getByRole("button", { name: "Dataset" }));
    await expect(onNestedAction).toHaveBeenCalledOnce();
    await expect(body.queryByRole("menu", { name: "Actions" })).toBeNull();

    await userEvent.click(trigger);
    await userEvent.hover(body.getByRole("menuitem", { name: "Destinations" }));
    await body.findByRole("menu", { name: "Destinations" });
    await userEvent.click(
      body.getByRole("searchbox", { name: "Search destinations…" }),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(body.queryByRole("menu", { name: "Destinations" })).toBeNull(),
    );

    await userEvent.hover(body.getByRole("menuitem", { name: "Unavailable" }));
    await expect(body.queryByRole("menu", { name: "Unavailable" })).toBeNull();
  },
});

const onRadioSelect = fn();

export const TestRadioItems = meta.story({
  name: "(Test) Radio items",
  args: {
    items: [
      {
        type: "radio",
        id: "small",
        title: "Small",
        checked: true,
        onSelect: onRadioSelect,
      },
      {
        type: "radio",
        id: "large",
        title: "Large",
        checked: false,
        onSelect: onRadioSelect,
      },
    ],
  },
  play: async ({ canvasElement }) => {
    onRadioSelect.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Open menu" }));
    const small = await body.findByRole("menuitemradio", { name: "Small" });
    await expect(small).toHaveAttribute("aria-checked", "true");

    await userEvent.click(small);
    await expect(onRadioSelect).not.toHaveBeenCalled();

    await userEvent.click(body.getByRole("menuitemradio", { name: "Large" }));
    await expect(onRadioSelect).toHaveBeenCalledOnce();
    // The menu fades in. Visibility is opacity, so this can fail until the
    // enter animation leaves 0.
    const menu = await body.findByRole("menu", { name: "Actions" });
    await waitFor(() => expect(menu).toBeVisible());
  },
});

export const TestNestedMenusStayWithinViewport = meta.story({
  name: "(Test) Nested menus stay within viewport",
  globals: { viewport: { value: "narrow", isRotated: false } },
  parameters: {
    viewport: {
      options: {
        narrow: {
          name: "Narrow phone",
          styles: { width: "320px", height: "640px" },
        },
      },
    },
  },
  args: {
    placement: "bottom-end",
    items: [
      {
        type: "item",
        id: "copy-observation",
        title: "Copy observation identifier",
        onClick: fn(),
      },
      {
        type: "submenu",
        id: "add-to",
        title: "Add to",
        items: [
          {
            type: "submenu",
            id: "datasets",
            title: "Datasets",
            search: { placeholder: "Search datasets…" },
            items: [
              {
                type: "item",
                id: "long-dataset",
                title:
                  "Customer support quality evaluation with additional reference answers",
                onClick: fn(),
              },
            ],
          },
        ],
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const document = canvasElement.ownerDocument;
    const body = within(document.body);
    const expectMenuWithinViewport = async (name: string) => {
      const menu = await body.findByRole("menu", { name });
      await waitFor(() => {
        const bounds = menu.getBoundingClientRect();
        expect(bounds.left).toBeGreaterThanOrEqual(0);
        expect(bounds.right).toBeLessThanOrEqual(
          document.documentElement.clientWidth,
        );
      });
    };

    await userEvent.click(canvas.getByRole("button", { name: "Open menu" }));
    await expectMenuWithinViewport("Actions");
    await userEvent.click(body.getByRole("menuitem", { name: "Add to" }));
    await expectMenuWithinViewport("Add to");
    await userEvent.click(body.getByRole("menuitem", { name: "Datasets" }));
    await expectMenuWithinViewport("Datasets");
    const search = body.getByRole("searchbox", { name: "Search datasets…" });
    await userEvent.type(search, "quality");
    await expect(search).toHaveValue("quality");
    await expect(
      body.getByRole("menuitem", {
        name: "Customer support quality evaluation with additional reference answers",
      }),
    ).toBeVisible();
  },
});

export const TestClearsTheSearch = meta.story({
  name: "(Test) Clears the search",
  args: {
    search: { placeholder: "Search items" },
    items: [
      { type: "item", id: "report", title: "Create report", onClick: fn() },
      { type: "item", id: "help", title: "Help", onClick: fn() },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Open menu" }));
    const search = body.getByRole("searchbox", { name: "Search items" });
    await expect(
      body.queryByRole("button", { name: "Clear search" }),
    ).toBeNull();

    await userEvent.type(search, "report");
    await expect(body.queryByRole("menuitem", { name: "Help" })).toBeNull();

    await userEvent.click(body.getByRole("button", { name: "Clear search" }));
    await expect(search).toHaveValue("");
    // Clearing filters the list back open without dismissing the menu around
    // it, and leaves focus in the field.
    await expect(body.getByRole("menu", { name: "Actions" })).toBeVisible();
    await expect(body.getByRole("menuitem", { name: "Help" })).toBeVisible();
    await expect(search).toHaveFocus();
  },
});

function KeepOpenCopyMenuStory() {
  const [isCopied, setIsCopied] = useState(false);

  return (
    <DropdownMenu
      title="Actions"
      items={[
        {
          type: "item",
          id: "copy",
          title: isCopied ? "Copied" : "Copy link",
          icon: isCopied ? Check : Copy,
          onClick: () => {
            setIsCopied(true);
            return false;
          },
        },
        {
          type: "item",
          id: "other",
          title: "Other action",
          onClick: fn(),
        },
      ]}
    >
      {({ getTriggerProps }) => (
        <button type="button" {...getTriggerProps()}>
          Open menu
        </button>
      )}
    </DropdownMenu>
  );
}

export const TestKeepOpenItem = meta.story({
  name: "(Test) Item keeps menu open when onClick returns false",
  render: () => <KeepOpenCopyMenuStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Open menu" }));
    const menu = body.getByRole("menu", { name: "Actions" });
    await waitFor(() => expect(menu).toBeVisible());

    await userEvent.click(body.getByRole("menuitem", { name: "Copy link" }));
    await expect(menu).toBeVisible();
    await expect(body.getByRole("menuitem", { name: "Copied" })).toBeVisible();

    await userEvent.click(body.getByRole("menuitem", { name: "Other action" }));
    await expect(body.queryByRole("menu", { name: "Actions" })).toBeNull();
  },
});
