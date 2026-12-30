import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { type BatchExportFeedbackState } from "../../hooks/useBatchExportAction";
import { BatchExportButton } from "./BatchExportButton";

const EXPORTS_HREF = "/project/project-1/settings/exports";

const baseArgs = {
  isRowLimitsPending: false,
  rowLimitOptions: [10_000, 50_000, 100_000],
  selectedRowLimit: 100_000,
  onSelectRowLimit: fn(),
  onExport: fn(),
  onDismissFeedback: fn(),
};

const meta = preview.meta({ component: BatchExportButton });

export const Default = meta.story({
  args: {
    ...baseArgs,
    feedback: { kind: "idle" },
    warningMessage:
      "Note: Filters on Comments are not included in trace exports.",
  },
});

export const Pending = meta.story({
  args: {
    ...baseArgs,
    feedback: { kind: "pending" },
  },
});

export const Queued = meta.story({
  args: {
    ...baseArgs,
    feedback: { kind: "queued", exportsHref: EXPORTS_HREF },
  },
});

export const ConflictError = meta.story({
  args: {
    ...baseArgs,
    feedback: {
      kind: "error",
      message: "An export is already running",
      exportsHref: EXPORTS_HREF,
    },
  },
});

export const GenericError = meta.story({
  args: {
    ...baseArgs,
    feedback: {
      kind: "error",
      message: "Couldn't start export",
    },
  },
});

export const Disabled = meta.story({
  args: {
    ...baseArgs,
    feedback: { kind: "idle" },
    disabledReason:
      "Batch exports are disabled on this instance by your administrator.",
  },
});

const onExportSpy = fn();
let triggerAutoReset: (() => void) | null = null;

export const TestInlineConfirmationAndDismiss = meta.story({
  name: "(Test) Inline confirmation and error dismiss",
  args: {
    ...baseArgs,
    feedback: { kind: "idle" },
  },
  render: (args) => {
    const [feedback, setFeedback] = useState<BatchExportFeedbackState>(
      args.feedback,
    );
    const [selectedRowLimit, setSelectedRowLimit] = useState(
      args.selectedRowLimit,
    );
    triggerAutoReset = () => setFeedback({ kind: "idle" });

    return (
      <div className="flex items-center gap-2">
        <BatchExportButton
          {...args}
          feedback={feedback}
          selectedRowLimit={selectedRowLimit}
          onSelectRowLimit={setSelectedRowLimit}
          onExport={(format) => {
            onExportSpy(format);
            if (format === "CSV") {
              setFeedback({ kind: "queued", exportsHref: EXPORTS_HREF });
            } else {
              setFeedback({
                kind: "error",
                message: "An export is already running",
                exportsHref: EXPORTS_HREF,
              });
            }
          }}
          onDismissFeedback={() => setFeedback({ kind: "idle" })}
        />
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    onExportSpy.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Export" }));
    await userEvent.click(await body.findByRole("button", { name: "As CSV" }));

    await expect(onExportSpy).toHaveBeenCalledWith("CSV");
    const status = canvas.getByRole("status");
    await waitFor(() => expect(status).toHaveFocus());
    await expect(within(status).getByText("Export queued")).toBeVisible();
    await expect(
      within(status).getByRole("link", { name: "View exports" }),
    ).toHaveAttribute("href", EXPORTS_HREF);

    // Trigger auto-reset deterministically and confirm focus returns to Export.
    triggerAutoReset?.();
    const exportButton = await canvas.findByRole("button", { name: "Export" });
    await waitFor(() => expect(exportButton).toHaveFocus());
  },
});

export const TestConflictErrorDismissReturnsToButton = meta.story({
  name: "(Test) Conflict error dismiss returns to export button",
  args: {
    ...baseArgs,
    feedback: {
      kind: "error",
      message: "An export is already running",
      exportsHref: EXPORTS_HREF,
    },
  },
  render: (args) => {
    const [feedback, setFeedback] = useState<BatchExportFeedbackState>(
      args.feedback,
    );
    return (
      <BatchExportButton
        {...args}
        feedback={feedback}
        onDismissFeedback={() => setFeedback({ kind: "idle" })}
      />
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const alert = canvas.getByRole("alert");

    await expect(
      within(alert).getByText("An export is already running"),
    ).toBeVisible();
    await expect(
      within(alert).getByRole("link", { name: "View exports" }),
    ).toHaveAttribute("href", EXPORTS_HREF);

    await userEvent.click(
      within(alert).getByRole("button", { name: "Dismiss" }),
    );
    const exportButton = canvas.getByRole("button", { name: "Export" });
    await expect(exportButton).toBeVisible();
    await expect(exportButton).toHaveFocus();
  },
});
