import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { IngestionLimitDialog } from "./IngestionLimitDialog";

const meta = preview.meta({
  component: IngestionLimitDialog,
  decorators: [withOpenOverlay],
  parameters: { layout: "fullscreen" },
  args: {
    setsOrganizationRule: false,
    isSaving: false,
    saveError: null,
    onSave: fn(),
  },
});

export const SetOrganizationLimit = meta.story({
  args: {
    target: {
      type: "window",
      projectId: null,
      interval: "DAILY",
      appliesTo: "All projects in this organization",
      existingLimit: null,
    },
  },
});

export const EditProjectLimit = meta.story({
  args: {
    setsOrganizationRule: true,
    target: {
      type: "window",
      projectId: "p1",
      interval: "DAILY",
      appliesTo: "llm-app",
      existingLimit: { limitValue: 100_000, currentUnits: 41_200 },
    },
  },
});

export const AddProjectLimit = meta.story({
  args: {
    setsOrganizationRule: true,
    target: {
      type: "choose-project",
      projects: [
        { id: "p1", name: "llm-app" },
        { id: "p2", name: "support-assistant" },
      ],
      existingLimits: [],
    },
  },
});

export const ProjectAlreadySetLimit = meta.story({
  name: "(Test) Project already set its own limit",
  args: {
    setsOrganizationRule: true,
    target: {
      type: "choose-project",
      projects: [{ id: "p1", name: "llm-app" }],
      existingLimits: [
        {
          id: "project-daily",
          projectId: "p1",
          projectName: "llm-app",
          interval: "DAILY",
          currentUnits: 41_200,
          limitValue: 100_000,
          resetsAtIso: "2026-12-30T00:00:00.000Z",
          enforcedByOrg: false,
        },
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByLabelText("Project"));
    await userEvent.click(await body.findByRole("option", { name: "llm-app" }));
    await waitFor(() =>
      expect(body.getByRole("button", { name: "Save limit" })).toBeDisabled(),
    );
  },
});

export const BelowCurrentUsage = meta.story({
  args: {
    target: {
      type: "window",
      projectId: "p1",
      interval: "DAILY",
      appliesTo: "llm-app",
      existingLimit: { limitValue: 40_000, currentUnits: 41_200 },
    },
  },
});

export const RejectsZero = meta.story({
  name: "(Test) Rejects zero",
  args: SetOrganizationLimit.input.args,
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.type(await body.findByLabelText("Billable units"), "0");
    await userEvent.click(body.getByRole("button", { name: "Save limit" }));
    await waitFor(() =>
      expect(
        body.getByText("Enter a whole number greater than 0."),
      ).toBeVisible(),
    );
    await expect(args.onSave).not.toHaveBeenCalled();
  },
});
