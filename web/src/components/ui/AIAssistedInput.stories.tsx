import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../.storybook/preview";
import { AIAssistedInput } from "./AIAssistedInput";

const meta = preview.meta({ component: AIAssistedInput });

export const Available = meta.story({
  args: {
    id: "available-name",
    value: "Factual correctness",
    placeholder: "Evaluator name",
    onChange: fn(),
    aiAssistance: { state: "idle", onGenerate: fn() },
  },
});

export const DescriptionAvailable = meta.story({
  args: {
    id: "available-description",
    value: "Scores whether an answer is factually correct.",
    placeholder: "Evaluator description",
    fieldName: "description",
    onChange: fn(),
    aiAssistance: { state: "idle", onGenerate: fn() },
  },
});

export const Generating = meta.story({
  args: {
    id: "generating-name",
    value: "",
    placeholder: "Generating a name…",
    onChange: fn(),
    aiAssistance: { state: "generating" },
  },
});

export const Unavailable = meta.story({
  args: {
    id: "unavailable-name",
    value: "Manually named evaluator",
    placeholder: "Evaluator name",
    onChange: fn(),
    aiAssistance: { state: "unavailable" },
  },
});

export const AiFeaturesOff = meta.story({
  name: "(Test) AI features off",
  args: {
    id: "ai-features-off-name",
    value: "",
    placeholder: "Evaluator name",
    onChange: fn(),
    aiAssistance: { state: "aiFeaturesOff", organizationId: "org-1" },
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvas.getByRole("button", { name: "Generate name with AI" }),
    ).toBeDisabled();

    await userEvent.hover(
      canvas.getByRole("group", { name: "Generate name with AI" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(
      () =>
        expect(
          body.getByText("AI features are disabled for this organization."),
        ).toBeVisible(),
      { timeout: 2000 },
    );
  },
});

const retriggerGeneration = fn();

export const RetriggersGeneration = meta.story({
  name: "(Test) Retriggers Generation",
  args: {
    id: "retrigger-name",
    value: "Factual correctness",
    placeholder: "Evaluator name",
    onChange: fn(),
    aiAssistance: {
      state: "idle",
      onGenerate: retriggerGeneration,
    },
  },
  play: async ({ canvas }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Regenerate name with AI" }),
    );
    await expect(retriggerGeneration).toHaveBeenCalledOnce();
  },
});
