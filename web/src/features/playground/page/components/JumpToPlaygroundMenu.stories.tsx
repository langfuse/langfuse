import { expect, fn, userEvent, within } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { JumpToPlaygroundMenu } from "./JumpToPlaygroundMenu";

const meta = preview.meta({
  component: JumpToPlaygroundMenu,
  args: {
    children: ({ getTriggerProps }) => (
      <button {...getTriggerProps()}>Open playground menu</button>
    ),
  },
});

export default meta;

const onIncludeOutputChange = fn();

export const Prompt = meta.story({
  args: {
    source: "prompt",
    onPlaygroundAction: fn(),
  },
});

export const Generation = meta.story({
  args: {
    source: "generation",
    includeOutput: false,
    onIncludeOutputChange: fn(),
    onPlaygroundAction: fn(),
  },
});

export const TestFreshPlayground = meta.story({
  name: "(Test) Opens a fresh playground",
  args: {
    source: "prompt",
    onPlaygroundAction: fn(),
  },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: "Open playground menu",
      }),
    );
    await userEvent.click(
      await within(canvasElement.ownerDocument.body).findByRole("button", {
        name: "Fresh playground",
      }),
    );
    await expect(args.onPlaygroundAction).toHaveBeenCalledWith("fresh");
  },
});

export const TestAddToExisting = meta.story({
  name: "(Test) Adds to an existing playground",
  args: {
    source: "prompt",
    onPlaygroundAction: fn(),
  },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: "Open playground menu",
      }),
    );
    await userEvent.click(
      await within(canvasElement.ownerDocument.body).findByRole("button", {
        name: "Add to existing",
      }),
    );
    await expect(args.onPlaygroundAction).toHaveBeenCalledWith("existing");
  },
});

export const TestIncludeOutput = meta.story({
  name: "(Test) Toggles include output",
  args: {
    source: "generation",
    includeOutput: false,
    onIncludeOutputChange,
    onPlaygroundAction: fn(),
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: "Open playground menu",
      }),
    );
    await userEvent.click(
      await body.findByRole("menuitemcheckbox", { name: "Include output" }),
    );
    await expect(onIncludeOutputChange).toHaveBeenCalledWith(true);
    // The menu unmounts when it closes; toBeVisible would race its fade-in.
    await expect(
      body.getByRole("menu", { name: "Playground" }),
    ).toBeInTheDocument();
  },
});
