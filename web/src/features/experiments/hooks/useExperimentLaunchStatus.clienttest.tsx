import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { useDialogExit } from "@/src/context/DialogExitContext/DialogExitContext.pure";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { ExperimentLaunchStatus } from "@/src/features/experiments/components/ExperimentLaunchStatus";
import {
  EXPERIMENT_LAUNCH_RESET_MS,
  useExperimentLaunchStatus,
} from "@/src/features/experiments/hooks/useExperimentLaunchStatus";

function TestDialogContent({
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

function LaunchFocusHarness() {
  const experimentLaunch = useExperimentLaunchStatus("ds-1");

  return (
    <LayerProvider>
      <button type="button">Other control</button>
      <DialogController
        renderDialog={({ closeDialog }) => (
          <TestDialogContent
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
          </TestDialogContent>
        )}
      >
        {({ openDialogFrom }) =>
          experimentLaunch.status.kind === "started" ? (
            <ExperimentLaunchStatus
              ref={experimentLaunch.statusRef}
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
    </LayerProvider>
  );
}

describe("useExperimentLaunchStatus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("tracks started state per scope key, pauses reset on hover, and clears on dismiss or scope change", () => {
    const { result, rerender } = renderHook(
      ({ scopeKey }: { scopeKey: string }) =>
        useExperimentLaunchStatus(scopeKey),
      { initialProps: { scopeKey: "prompt-1" } },
    );

    expect(result.current.status).toEqual({ kind: "idle" });

    act(() => {
      result.current.markStarted({
        label: "Experiment started",
        href: "/project/p1/experiments/results?baseline=run-1",
      });
    });

    expect(result.current.status).toEqual({
      kind: "started",
      label: "Experiment started",
      href: "/project/p1/experiments/results?baseline=run-1",
    });

    // Hovering pauses the auto-reset timer.
    act(() => {
      result.current.onPauseReset();
      vi.advanceTimersByTime(30_000);
    });
    expect(result.current.status.kind).toBe("started");

    // Switching scope hides the previous prompt's status immediately.
    rerender({ scopeKey: "prompt-2" });
    expect(result.current.status).toEqual({ kind: "idle" });

    // Resuming on a new launch auto-resets after the timer elapses.
    act(() => {
      result.current.markStarted({ label: "Remote experiment started" });
    });
    act(() => {
      result.current.onPauseReset();
      result.current.onResumeReset();
      vi.advanceTimersByTime(EXPERIMENT_LAUNCH_RESET_MS);
    });
    expect(result.current.status).toEqual({ kind: "idle" });
  });

  it("restores focus to the status pill on launch, to the trigger on dismiss or reset, and never steals focus elsewhere", () => {
    render(<LaunchFocusHarness />);

    // Cancel via Escape returns focus to the Run experiment trigger.
    const triggerBeforeCancel = screen.getByRole("button", {
      name: "Run experiment",
    });
    triggerBeforeCancel.focus();
    fireEvent.click(triggerBeforeCancel);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(document.activeElement).toBe(triggerBeforeCancel);

    // Launch swaps the trigger for the status pill and moves focus to the pill.
    fireEvent.click(triggerBeforeCancel);
    fireEvent.click(screen.getByRole("button", { name: "Submit experiment" }));
    act(() => {
      vi.advanceTimersByTime(0);
    });
    const statusPill = screen.getByRole("status");
    expect(document.activeElement).toBe(statusPill);

    // Dismissing from inside the pill restores focus to the remounted trigger.
    const dismissButton = screen.getByRole("button", { name: "Dismiss" });
    dismissButton.focus();
    fireEvent.click(dismissButton);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Run experiment" }),
    );

    // Auto-resetting while focus remains on the pill restores focus to the trigger.
    fireEvent.click(screen.getByRole("button", { name: "Run experiment" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit experiment" }));
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(document.activeElement).toBe(screen.getByRole("status"));
    act(() => {
      vi.advanceTimersByTime(EXPERIMENT_LAUNCH_RESET_MS);
    });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Run experiment" }),
    );

    // Auto-resetting after focus moved elsewhere does not steal focus.
    fireEvent.click(screen.getByRole("button", { name: "Run experiment" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit experiment" }));
    act(() => {
      vi.advanceTimersByTime(0);
    });
    const otherControl = screen.getByRole("button", { name: "Other control" });
    otherControl.focus();
    act(() => {
      vi.advanceTimersByTime(EXPERIMENT_LAUNCH_RESET_MS);
    });
    expect(document.activeElement).toBe(otherControl);
  });
});
