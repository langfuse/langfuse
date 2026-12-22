import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "@/.storybook/preview";
import {
  AddCustomModelDialog,
  type AddCustomModelDialogProps,
} from "./AddCustomModelDialog";

const meta = preview.meta({
  component: AddCustomModelDialog,
  decorators: [withOpenOverlay],
});

const MODEL_ID = "eu.anthropic.claude-opus-4-7";

const args: AddCustomModelDialogProps = {
  connections: [
    { id: "conn-bedrock", name: "Bedrock-prod", provider: "BEDROCK" as const },
    { id: "conn-openai", name: "OpenAI-primary", provider: "OPENAI" as const },
  ],
  connectionId: "conn-bedrock",
  onConnectionChange: fn(),
  modelId: "",
  onModelIdChange: fn(),
  existingModels: ["gpt-4o", "gpt-4o-mini"],
  existingModelsFailed: false,
  isAdding: false,
  isTesting: false,
  onAdd: fn(async () => true),
  onAdded: fn(),
  onTest: fn(async () => ({ success: true as const, durationMs: 420 })),
};

const failedTestArgs: AddCustomModelDialogProps = {
  ...args,
  onTest: fn(async () => ({
    success: false as const,
    status: "404 Not Found",
    error: `This connection cannot access ${MODEL_ID} in the selected region.`,
  })),
};

function StatefulAddCustomModelDialog(storyArgs: AddCustomModelDialogProps) {
  const [connectionId, setConnectionId] = useState(storyArgs.connectionId);
  const [modelId, setModelId] = useState(storyArgs.modelId);
  return (
    <AddCustomModelDialog
      {...storyArgs}
      connectionId={connectionId}
      onConnectionChange={setConnectionId}
      modelId={modelId}
      onModelIdChange={setModelId}
    />
  );
}

export const Empty = meta.story({ args });

export const NoPriceFound = meta.story({
  args: {
    ...args,
    connectionId: "conn-openai",
    modelId: "ft:gpt-4o-mini:my-org::abc123",
    modelPriceStatus: "missing" as const,
    canSetPrice: true,
  },
});

export const Adding = meta.story({
  args: { ...args, isAdding: true },
});

export const BeforeTest = meta.story({
  name: "(Test) Requires a test request before adding",
  args,
  render: StatefulAddCustomModelDialog,
  play: async ({ canvasElement }) => {
    const dialog = within(canvasElement.ownerDocument.body);
    await userEvent.type(dialog.getByLabelText("Model ID"), MODEL_ID);
    await waitFor(() =>
      expect(
        dialog.getByText(
          "This model hasn't been tested with this connection yet.",
        ),
      ).toBeVisible(),
    );
    await expect(
      dialog.getByRole("button", { name: "Add model" }),
    ).toBeDisabled();
  },
});

export const AlreadyListed = meta.story({
  name: "(Test) Flags a model that is already listed",
  args,
  render: StatefulAddCustomModelDialog,
  play: async ({ canvasElement }) => {
    const dialog = within(canvasElement.ownerDocument.body);
    await userEvent.type(dialog.getByLabelText("Model ID"), "gpt-4o");
    await waitFor(() =>
      expect(dialog.getByText("This model is already listed.")).toBeVisible(),
    );
    // The disabled button ignores the pointer; its tooltip wrapper receives the hover.
    const addButtonWrapper = dialog.getByRole("button", {
      name: "Add model",
    }).parentElement;
    if (!addButtonWrapper) throw new Error("Add model wrapper not rendered");
    await userEvent.hover(addButtonWrapper);
    await waitFor(() =>
      expect(addButtonWrapper).toHaveAccessibleDescription(
        "This model is already listed.",
      ),
    );
  },
});

export const TestSucceeded = meta.story({
  name: "(Test) Enables adding after a successful test request",
  args,
  render: StatefulAddCustomModelDialog,
  play: async ({ canvasElement }) => {
    const dialog = within(canvasElement.ownerDocument.body);
    await userEvent.type(dialog.getByLabelText("Model ID"), MODEL_ID);
    await userEvent.click(
      dialog.getByRole("button", { name: "Send test request" }),
    );
    await waitFor(() =>
      expect(dialog.getByText("Request accepted")).toBeVisible(),
    );
    await expect(
      dialog.getByText(
        "The provider responded in 420ms. This model is ready to add.",
      ),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Add model" }),
    ).toBeEnabled();
  },
});

export const TestFailed = meta.story({
  name: "(Test) Shows the provider error for a failed test request",
  args: failedTestArgs,
  render: StatefulAddCustomModelDialog,
  play: async ({ canvasElement }) => {
    const dialog = within(canvasElement.ownerDocument.body);
    await userEvent.type(dialog.getByLabelText("Model ID"), MODEL_ID);
    await userEvent.click(
      dialog.getByRole("button", { name: "Send test request" }),
    );
    await waitFor(() =>
      expect(dialog.getByText("Request failed — 404 Not Found")).toBeVisible(),
    );
    await expect(
      dialog.getByRole("button", { name: "Test again" }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Add model" }),
    ).toBeDisabled();
  },
});

export const EditingClearsTestResult = meta.story({
  name: "(Test) Clears the test result when the model ID changes",
  args,
  render: StatefulAddCustomModelDialog,
  play: async ({ canvasElement }) => {
    const dialog = within(canvasElement.ownerDocument.body);
    const input = dialog.getByLabelText("Model ID");
    await userEvent.type(input, MODEL_ID);
    await userEvent.click(
      dialog.getByRole("button", { name: "Send test request" }),
    );
    await dialog.findByText("Request accepted");
    await userEvent.type(input, "-v2");
    await expect(dialog.queryByText("Request accepted")).toBeNull();
    await expect(
      dialog.getByRole("button", { name: "Add model" }),
    ).toBeDisabled();
  },
});

export const ModelsLoading = meta.story({
  name: "(Test) Blocks adding until the connection's models load",
  args: { ...args, existingModels: undefined },
  render: StatefulAddCustomModelDialog,
  play: async ({ canvasElement }) => {
    const dialog = within(canvasElement.ownerDocument.body);
    await userEvent.type(dialog.getByLabelText("Model ID"), MODEL_ID);
    await userEvent.click(
      dialog.getByRole("button", { name: "Send test request" }),
    );
    await dialog.findByText("Request accepted");
    await expect(
      dialog.getByRole("button", { name: "Add model" }),
    ).toBeDisabled();
  },
});

export const SwitchingConnectionClearsTestResult = meta.story({
  name: "(Test) Clears the test result when the connection changes",
  args,
  render: StatefulAddCustomModelDialog,
  play: async ({ canvasElement }) => {
    const dialog = within(canvasElement.ownerDocument.body);
    await userEvent.type(dialog.getByLabelText("Model ID"), MODEL_ID);
    await userEvent.click(
      dialog.getByRole("button", { name: "Send test request" }),
    );
    await dialog.findByText("Request accepted");
    await userEvent.click(dialog.getByLabelText("Connection"));
    await userEvent.click(
      await dialog.findByRole("option", { name: "OpenAI-primary" }),
    );
    await expect(dialog.queryByText("Request accepted")).toBeNull();
    await expect(
      dialog.getByRole("button", { name: "Add model" }),
    ).toBeDisabled();
  },
});
