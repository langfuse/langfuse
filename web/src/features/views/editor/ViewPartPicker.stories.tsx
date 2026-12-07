import { type ComponentProps } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { Button } from "@/src/components/design-system/Button/Button";
import { ViewPartPicker } from "./ViewPartPicker";

type PickerProps = ComponentProps<typeof ViewPartPicker>;
const trigger: PickerProps["children"] = ({ openDialog }) => (
  <Button text="Choose" onClick={() => openDialog()} />
);

const meta = preview.meta({ component: ViewPartPicker });

export const Widgets = meta.story({
  args: {
    kind: "block",
    onSelect: fn(),
    children: trigger,
  } satisfies PickerProps,
});

export const APIs = meta.story({
  name: "APIs",
  args: {
    kind: "request",
    onSelect: fn(),
    children: trigger,
  } satisfies PickerProps,
});

export const Transforms = meta.story({
  args: {
    kind: "transform",
    onSelect: fn(),
    children: trigger,
  } satisfies PickerProps,
});

export const SearchAndChooseAPI = meta.story({
  name: "(Test) Search and choose an API",
  args: {
    kind: "request",
    onSelect: fn(),
    children: trigger,
  } satisfies PickerProps,
  play: async ({ args, canvas, canvasElement }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Choose" }));
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.type(
      body.getByPlaceholderText("Search APIs"),
      "dataset items",
    );
    await expect(
      body.queryByRole("button", { name: /^Skills / }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      body.getByRole("button", { name: /^Dataset items / }),
    );
    await expect(args.onSelect).toHaveBeenCalledWith({
      kind: "resource",
      resource: "datasetItems",
    });
    await waitFor(() =>
      expect(body.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  },
});

export const ChooseChart = meta.story({
  name: "(Test) Choose a chart type",
  args: {
    kind: "block",
    onSelect: fn(),
    children: trigger,
  } satisfies PickerProps,
  play: async ({ args, canvas, canvasElement }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Choose" }));
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(body.getByRole("button", { name: /^Big number$/ }));
    await expect(args.onSelect).toHaveBeenCalledWith({
      kind: "chart",
      chartType: "NUMBER",
    });
  },
});
