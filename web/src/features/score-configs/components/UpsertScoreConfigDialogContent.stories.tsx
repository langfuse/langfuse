import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import { TRPCClientError } from "@trpc/client";
import { type ComponentProps } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";

import { UpsertScoreConfigDialogContent } from "./UpsertScoreConfigDialogContent";

const defaultArgs = {
  mode: "create",
  defaultValues: {
    dataType: "NUMERIC",
    minValue: undefined,
    maxValue: undefined,
    name: "",
  },
  onSubmit: fn().mockResolvedValue(undefined),
  onFormSuccess: fn(),
} satisfies ComponentProps<typeof UpsertScoreConfigDialogContent>;

const meta = preview.meta({
  component: UpsertScoreConfigDialogContent,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [withOpenOverlay],
});

export const Create = meta.story({
  args: defaultArgs,
});

export const Edit = meta.story({
  args: {
    ...defaultArgs,
    mode: "edit",
    defaultValues: {
      id: "config-1",
      name: "Answer quality",
      dataType: "NUMERIC",
      minValue: 0,
      maxValue: 1,
      description: "How well the answer addresses the question.",
    },
  },
});

export const AddsCategories = meta.story({
  name: "(Test) Adds categories",
  args: defaultArgs,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(body.getByRole("combobox"));
    const categoricalOption = (await body.findAllByText("CATEGORICAL")).find(
      (element) => element.tagName !== "OPTION",
    );
    if (!categoricalOption) {
      throw new Error("Categorical data type option is not available.");
    }
    await userEvent.click(categoricalOption);
    await userEvent.click(body.getByRole("button", { name: "Add category" }));

    await waitFor(() =>
      expect(body.getByRole("button", { name: "Add category" })).toBeVisible(),
    );
    await expect(body.getAllByRole("textbox")).toHaveLength(6);
  },
});

export const SubmitsConfig = meta.story({
  name: "(Test) Submits config",
  args: defaultArgs,
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.type(
      body.getByRole("textbox", { name: "Name" }),
      "Answer quality",
    );
    await userEvent.click(body.getByRole("button", { name: "Submit" }));

    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Answer quality",
        dataType: "NUMERIC",
      }),
    );
    await expect(args.onFormSuccess).toHaveBeenCalledOnce();
  },
});

export const ValidatesBeforeSubmitting = meta.story({
  name: "(Test) Validates before submitting",
  args: defaultArgs,
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(body.getByRole("button", { name: "Submit" }));

    await waitFor(() =>
      expect(body.getByText("This field is required.")).toBeVisible(),
    );
    await expect(args.onSubmit).not.toHaveBeenCalled();
  },
});

// The issue list a tRPC procedure returns when its input schema rejects the request.
const serverIssues = JSON.stringify([
  {
    origin: "string",
    code: "too_big",
    maximum: 80,
    inclusive: true,
    path: ["name"],
    message: "Too big: expected string to have <=80 characters",
  },
  {
    expected: "string",
    code: "invalid_type",
    path: ["projectId"],
    message: "Invalid input: expected string, received undefined",
  },
]);

const submitRejectedByServer =
  fn<ComponentProps<typeof UpsertScoreConfigDialogContent>["onSubmit"]>();

export const ShowsServerValidationErrors = meta.story({
  name: "(Test) Shows server validation errors inline",
  args: { ...defaultArgs, onSubmit: submitRejectedByServer },
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    submitRejectedByServer.mockRejectedValueOnce(
      new TRPCClientError(serverIssues, {
        result: {
          error: {
            message: serverIssues,
            code: -32600,
            data: { code: "BAD_REQUEST", httpStatus: 400 },
          },
        },
      }),
    );

    await userEvent.type(
      body.getByRole("textbox", { name: "Name" }),
      "Answer quality",
    );
    await userEvent.click(body.getByRole("button", { name: "Submit" }));

    await waitFor(() =>
      expect(body.getByText("Enter at most 80 characters.")).toBeVisible(),
    );
    await expect(body.getByRole("alert")).toHaveTextContent(
      "Project ID: This field is required.",
    );
    await expect(body.queryByText(/too_big/)).toBeNull();
    await expect(args.onFormSuccess).not.toHaveBeenCalled();

    await userEvent.clear(body.getByRole("textbox", { name: "Name" }));
    await userEvent.click(body.getByRole("button", { name: "Submit" }));

    await waitFor(() =>
      expect(body.getByText("This field is required.")).toBeVisible(),
    );
    await expect(body.getByRole("alert")).toBeEmptyDOMElement();
  },
});
