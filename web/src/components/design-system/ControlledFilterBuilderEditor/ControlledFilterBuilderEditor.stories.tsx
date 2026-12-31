import { useState, type ComponentProps } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import preview from "@/.storybook/preview";
import { ControlledFilterBuilderEditor } from "./ControlledFilterBuilderEditor";

const defaultArgs = {
  columns: [{ id: "name", name: "Name", type: "string", internal: "name" }],
  draft: [{}],
  pickerState: { status: "closed" },
  onPickerStateChange: fn(),
  onDraftChange: fn(),
} satisfies ComponentProps<typeof ControlledFilterBuilderEditor>;

const meta = preview.meta({ component: ControlledFilterBuilderEditor });

export const ExternalDraft = meta.story({
  name: "(Test) External draft",
  args: defaultArgs,
  render: function Render(args) {
    const [draft, setDraft] = useState<
      ComponentProps<typeof ControlledFilterBuilderEditor>["draft"]
    >(args.draft);
    const [editorVersion, setEditorVersion] = useState(0);
    const [pickerState, setPickerState] = useState<
      ComponentProps<typeof ControlledFilterBuilderEditor>["pickerState"]
    >(args.pickerState);

    return (
      <>
        <ControlledFilterBuilderEditor
          {...args}
          draft={draft}
          pickerState={pickerState}
          onPickerStateChange={setPickerState}
          key={editorVersion}
          onDraftChange={(next, result) => {
            setDraft(next);
            args.onDraftChange(next, result);
          }}
        />
        <button
          type="button"
          onClick={() => {
            setEditorVersion(editorVersion + 1);
            setDraft([{}]);
            setPickerState({ status: "closed" });
          }}
        >
          Reset draft
        </button>
      </>
    );
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByLabelText("Column"));
    await userEvent.click(await page.findByRole("option", { name: "Name" }));

    await expect(canvas.getByRole("textbox", { name: "Value" })).toBeEnabled();
    await expect(args.onDraftChange).toHaveBeenCalledWith(
      [expect.objectContaining({ column: "Name", operator: "=" })],
      { validFilters: [] },
    );

    await userEvent.click(canvas.getByRole("button", { name: "Reset draft" }));
    await expect(canvas.getByRole("textbox", { name: "Value" })).toBeDisabled();
  },
});

export const MultiValueInForm = meta.story({
  name: "(Test) Select a multi-value option inside a form",
  args: {
    ...defaultArgs,
    columns: [
      {
        id: "tags",
        name: "Tags",
        type: "arrayOptions",
        internal: "tags",
        options: [{ value: "chat" }, { value: "evaluation" }],
      },
    ],
    draft: [
      { column: "Tags", type: "arrayOptions", operator: "any of", value: [] },
    ],
  },
  render: function Render(args) {
    const [draft, setDraft] = useState(args.draft);
    const [pickerState, setPickerState] = useState(args.pickerState);

    return (
      <form>
        <ControlledFilterBuilderEditor
          {...args}
          draft={draft}
          pickerState={pickerState}
          onPickerStateChange={setPickerState}
          onDraftChange={(next, result) => {
            setDraft(next);
            args.onDraftChange(next, result);
          }}
        />
      </form>
    );
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("combobox", { name: "Values" }));
    await userEvent.click(await page.findByRole("option", { name: "chat" }));

    await expect(
      await canvas.findByRole("button", { name: "Remove chat" }),
    ).toBeVisible();
    await expect(args.onDraftChange).toHaveBeenLastCalledWith(
      [expect.objectContaining({ value: ["chat"] })],
      { validFilters: [expect.objectContaining({ value: ["chat"] })] },
    );
  },
});

export const TypedValues = MultiValueInForm.extend({
  name: "(Test) Enter only adds typed values",
  args: {
    columns: [
      {
        id: "session",
        name: "Session ID",
        type: "string",
        internal: "session",
        multipleValues: true,
      },
    ],
    draft: [
      {
        column: "Session ID",
        type: "stringOptions",
        operator: "any of",
        value: ["id-10"],
      },
    ],
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("combobox", { name: "Values" }));
    await userEvent.type(
      await page.findByPlaceholderText("Add value"),
      "id-1{Enter}{Enter}",
    );

    await expect(args.onDraftChange).toHaveBeenLastCalledWith(
      [expect.objectContaining({ value: ["id-10", "id-1"] })],
      expect.anything(),
    );
  },
});
