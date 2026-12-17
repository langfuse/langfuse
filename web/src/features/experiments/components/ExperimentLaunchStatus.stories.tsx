import * as DialogPrimitive from "@radix-ui/react-dialog";
import { type ReactNode } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { useDialogExit } from "@/src/context/DialogExitContext/DialogExitContext.pure";
import { useExperimentLaunchStatus } from "@/src/features/experiments/hooks/useExperimentLaunchStatus";
import { ExperimentLaunchStatus } from "./ExperimentLaunchStatus";

const meta = preview.meta({
  component: ExperimentLaunchStatus,
});

function LaunchDialogContent({
  onCloseAutoFocus,
  children,
}: {
  onCloseAutoFocus: (event: Event) => void;
  children: ReactNode;
}) {
  const { contentRef, handleCloseAutoFocus } = useDialogExit(onCloseAutoFocus);

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Content
        ref={contentRef}
        aria-describedby={undefined}
        onCloseAutoFocus={handleCloseAutoFocus}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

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

export const TestFocusAcrossLaunchAndDismiss = meta.story({
  name: "(Test) Focus moves to status pill on launch and returns on dismiss",
  args: {
    label: "Experiment started",
    onDismiss: fn(),
  },
  render: function Render() {
    const experimentLaunch = useExperimentLaunchStatus("ds-1");

    return (
      <DialogController
        renderDialog={({ closeDialog }) => (
          <LaunchDialogContent
            onCloseAutoFocus={experimentLaunch.onDialogCloseAutoFocus}
          >
            <DialogPrimitive.Title>Create experiment</DialogPrimitive.Title>
            <button
              type="button"
              onClick={() => {
                closeDialog();
                experimentLaunch.markStarted({
                  label: "Experiment started",
                  href: "/project/p1/experiments/results?baseline=run-1",
                });
              }}
            >
              Submit experiment
            </button>
          </LaunchDialogContent>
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
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    const triggerBeforeCancel = canvas.getByRole("button", {
      name: "Run experiment",
    });
    await userEvent.click(triggerBeforeCancel);
    await body.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(triggerBeforeCancel).toHaveFocus());

    await userEvent.click(triggerBeforeCancel);
    await userEvent.click(
      await body.findByRole("button", { name: "Submit experiment" }),
    );
    const statusPill = await canvas.findByRole("status");
    await waitFor(() => expect(statusPill).toHaveFocus());

    const dismissButton = within(statusPill).getByRole("button", {
      name: "Dismiss",
    });
    await userEvent.click(dismissButton);
    const restoredTrigger = await canvas.findByRole("button", {
      name: "Run experiment",
    });
    await waitFor(() => expect(restoredTrigger).toHaveFocus());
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
            <LaunchDialogContent
              onCloseAutoFocus={experimentLaunch.onDialogCloseAutoFocus}
            >
              <DialogPrimitive.Title>Create experiment</DialogPrimitive.Title>
              <p>Launching…</p>
            </LaunchDialogContent>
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
    await body.findByRole("dialog");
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
