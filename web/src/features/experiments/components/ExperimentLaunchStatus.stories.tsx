import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { useExperimentLaunchStatus } from "@/src/features/experiments/hooks/useExperimentLaunchStatus";
import { ExperimentLaunchStatus } from "./ExperimentLaunchStatus";

const meta = preview.meta({
  component: ExperimentLaunchStatus,
});

export const Default = meta.story({
  args: {
    label: "Experiment started",
    href: "/project/project-1/experiments/results?baseline=run-1",
    onDismiss: fn(),
  },
});

export const Completed = meta.story({
  args: {
    label: "Evaluation queued for up to 300 items across 3 experiments",
    href: "/project/project-1/settings/batch-actions",
    linkText: "View batch actions",
    isPending: false,
    onDismiss: fn(),
  },
});

export const Compact = meta.story({
  args: {
    label: "Started",
    title: "Experiment started",
    href: "/project/project-1/experiments/results?baseline=run-1",
    size: "sm",
    onDismiss: fn(),
  },
});

let resolvePendingLaunch: (() => void) | null = null;

export const TestFocusOnDelayedLaunchAfterDialogClose = meta.story({
  name: "(Test) Focus moves to status pill when pending launch succeeds after dialog close",
  args: {
    label: "Experiment started",
    onDismiss: fn(),
  },
  render: function Render() {
    const experimentLaunch = useExperimentLaunchStatus("ds-2");
    resolvePendingLaunch = () =>
      experimentLaunch.markStarted({
        label: "Experiment started",
        href: "/project/p1/experiments/results?baseline=run-2",
      });

    return (
      <div className="flex items-center gap-2">
        <button type="button">Other control</button>
        <DialogController
          renderDialog={() => (
            <Dialog title="Create experiment" text="Launching experiment…" />
          )}
        >
          {({ openDialogFrom }) =>
            experimentLaunch.status.kind === "started" ? (
              <ExperimentLaunchStatus
                ref={experimentLaunch.setStatusRef}
                label={experimentLaunch.status.label}
                href={experimentLaunch.status.href}
                onDismiss={experimentLaunch.dismiss}
                onPauseReset={experimentLaunch.onPauseReset}
                onResumeReset={experimentLaunch.onResumeReset}
              />
            ) : (
              <button
                ref={experimentLaunch.setTriggerRef}
                type="button"
                onClick={(event) => openDialogFrom(event.currentTarget)}
              >
                Run experiment
              </button>
            )
          }
        </DialogController>
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    const trigger = canvas.getByRole("button", { name: "Run experiment" });
    await userEvent.click(trigger);
    await body.findByRole("dialog", { name: "Create experiment" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());

    // Simulate a pending mutation resolving while focus is still on the trigger.
    resolvePendingLaunch?.();
    const statusPill = await canvas.findByRole("status");
    await waitFor(() => expect(statusPill).toHaveFocus());

    // Dismissing returns focus to the trigger.
    await userEvent.click(
      within(statusPill).getByRole("button", { name: "Dismiss" }),
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Run experiment" }),
      ).toHaveFocus(),
    );

    // If focus moved elsewhere before a pending launch finishes, do not steal it.
    const otherControl = canvas.getByRole("button", { name: "Other control" });
    otherControl.focus();
    expect(otherControl).toHaveFocus();
    resolvePendingLaunch?.();
    await canvas.findByRole("status");
    expect(otherControl).toHaveFocus();
  },
});

let triggerQueuedEvaluation: (() => void) | null = null;

export const TestToolbarDismissFocusFallback = meta.story({
  name: "(Test) Dismissing a standalone toolbar pill moves focus to the nearest toolbar control",
  args: {
    label: "Evaluation queued for up to 300 items across 3 experiments",
    isPending: false,
    onDismiss: fn(),
  },
  render: function Render() {
    const queuedEvaluation = useExperimentLaunchStatus("project-1");
    triggerQueuedEvaluation = () =>
      queuedEvaluation.markStarted({
        label: "Evaluation queued for up to 300 items across 3 experiments",
      });

    return (
      <div className="flex items-center gap-2">
        <button type="button">Columns</button>
        {queuedEvaluation.status.kind === "started" ? (
          <ExperimentLaunchStatus
            ref={queuedEvaluation.setStatusRef}
            isPending={false}
            label={queuedEvaluation.status.label}
            href="/project/project-1/settings/batch-actions"
            linkText="View batch actions"
            onDismiss={queuedEvaluation.dismiss}
            onPauseReset={queuedEvaluation.onPauseReset}
            onResumeReset={queuedEvaluation.onResumeReset}
          />
        ) : null}
        <button type="button">Refresh</button>
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    triggerQueuedEvaluation?.();
    const statusPill = await canvas.findByRole("status");
    const dismissButton = within(statusPill).getByRole("button", {
      name: "Dismiss",
    });

    await userEvent.click(dismissButton);
    await waitFor(() =>
      expect(canvas.queryByRole("status")).not.toBeInTheDocument(),
    );
    expect(canvas.getByRole("button", { name: "Columns" })).toHaveFocus();
  },
});

export const TestCompactAccessibleNames = meta.story({
  name: "(Test) Compact status pill exposes full accessible name and descriptive link",
  args: {
    label: "Started",
    title: "Experiment started",
    href: "/project/project-1/experiments/results?baseline=run-1",
    size: "sm",
    onDismiss: fn(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const status = canvas.getByRole("status", { name: "Experiment started" });
    expect(status).toBeVisible();
    expect(
      within(status).getByRole("link", { name: "View experiment" }),
    ).toHaveAttribute(
      "href",
      "/project/project-1/experiments/results?baseline=run-1",
    );
  },
});
