import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  EXPERIMENT_LAUNCH_RESET_MS,
  useExperimentLaunchStatus,
} from "@/src/features/experiments/hooks/useExperimentLaunchStatus";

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

  it("routes onDialogCloseAutoFocus to the status pill, falls back to the trigger, and yields to another dialog", () => {
    const { result } = renderHook(() => useExperimentLaunchStatus("ds-1"));
    const statusEl = document.createElement("div");
    statusEl.tabIndex = -1;
    const triggerEl = document.createElement("button");
    const otherDialog = document.createElement("div");
    otherDialog.setAttribute("role", "dialog");
    const otherDialogButton = document.createElement("button");
    otherDialog.appendChild(otherDialogButton);
    document.body.append(statusEl, triggerEl, otherDialog);

    try {
      act(() => {
        result.current.setStatusRef(statusEl);
        result.current.setTriggerRef(triggerEl);
      });

      const launchCloseEvent = new Event("focus", { cancelable: true });
      result.current.onDialogCloseAutoFocus(launchCloseEvent);
      expect(launchCloseEvent.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(statusEl);

      // When the status pill is absent, close autofocus falls back to the trigger.
      act(() => {
        result.current.setStatusRef(null);
      });
      const cancelCloseEvent = new Event("focus", { cancelable: true });
      result.current.onDialogCloseAutoFocus(cancelCloseEvent);
      expect(cancelCloseEvent.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(triggerEl);

      // When focus moved into another open dialog, close autofocus does not steal it.
      otherDialogButton.focus();
      const chainedDialogEvent = new Event("focus", { cancelable: true });
      result.current.onDialogCloseAutoFocus(chainedDialogEvent);
      expect(chainedDialogEvent.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(otherDialogButton);
    } finally {
      statusEl.remove();
      triggerEl.remove();
      otherDialog.remove();
    }
  });
});
