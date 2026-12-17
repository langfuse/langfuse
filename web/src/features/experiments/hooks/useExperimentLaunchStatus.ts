import { useCallback, useEffect, useRef, useState } from "react";

/** @internal */
export const EXPERIMENT_LAUNCH_RESET_MS = 12_000;

type ExperimentLaunchState =
  | { kind: "idle" }
  | { kind: "started"; label: string; href?: string };

type ScopedExperimentLaunch = {
  scopeKey: string | undefined;
  label: string;
  href?: string;
};

export function useExperimentLaunchStatus(scopeKey: string | undefined) {
  const [launched, setLaunched] = useState<ScopedExperimentLaunch | null>(null);
  const resetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const shouldRestoreTriggerFocusRef = useRef(false);

  const clearResetTimer = () => {
    if (resetTimeoutRef.current !== null) {
      clearTimeout(resetTimeoutRef.current);
      resetTimeoutRef.current = null;
    }
  };

  const captureFocusBeforeHide = () => {
    const active = document.activeElement;
    if (
      active instanceof Node &&
      statusRef.current !== null &&
      statusRef.current.contains(active)
    ) {
      shouldRestoreTriggerFocusRef.current = true;
    }
  };

  const scheduleResetTimer = () => {
    clearResetTimer();
    resetTimeoutRef.current = setTimeout(() => {
      resetTimeoutRef.current = null;
      captureFocusBeforeHide();
      setLaunched(null);
    }, EXPERIMENT_LAUNCH_RESET_MS);
  };

  useEffect(() => {
    return () => {
      clearResetTimer();
    };
  }, []);

  const setTriggerRef = useCallback((node: HTMLButtonElement | null) => {
    triggerRef.current = node;
    if (node && shouldRestoreTriggerFocusRef.current) {
      shouldRestoreTriggerFocusRef.current = false;
      node.focus();
    }
  }, []);

  const onDialogCloseAutoFocus = (event: Event) => {
    const focusedDialog = document.activeElement?.closest(
      '[role="dialog"], [role="alertdialog"]',
    );
    if (focusedDialog && focusedDialog !== event.target) return;

    if (statusRef.current?.isConnected) {
      event.preventDefault();
      statusRef.current.focus();
      return;
    }

    if (triggerRef.current?.isConnected) {
      event.preventDefault();
      triggerRef.current.focus();
    }
  };

  const markStarted = ({ label, href }: { label: string; href?: string }) => {
    shouldRestoreTriggerFocusRef.current = false;
    setLaunched({ scopeKey, label, href });
    scheduleResetTimer();
  };

  const dismiss = () => {
    captureFocusBeforeHide();
    clearResetTimer();
    setLaunched(null);
  };

  const onPauseReset = () => {
    clearResetTimer();
  };

  const onResumeReset = () => {
    if (launched !== null && launched.scopeKey === scopeKey) {
      scheduleResetTimer();
    }
  };

  const status: ExperimentLaunchState =
    launched !== null && launched.scopeKey === scopeKey
      ? { kind: "started", label: launched.label, href: launched.href }
      : { kind: "idle" };

  return {
    status,
    statusRef,
    setTriggerRef,
    onDialogCloseAutoFocus,
    markStarted,
    dismiss,
    onPauseReset,
    onResumeReset,
  };
}
