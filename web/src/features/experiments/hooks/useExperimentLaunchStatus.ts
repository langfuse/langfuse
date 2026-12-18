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

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "a[href]",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function isFocusableCandidate(candidate: Element): candidate is HTMLElement {
  if (!(candidate instanceof HTMLElement)) return false;
  if (candidate.closest('[inert], [aria-hidden="true"]')) return false;
  if (candidate.getClientRects().length === 0) return false;
  return window.getComputedStyle(candidate).visibility !== "hidden";
}

function findNearestFocusableOutside(
  statusEl: HTMLElement,
): HTMLElement | null {
  let ancestor = statusEl.parentElement;
  while (
    ancestor &&
    ancestor !== document.body &&
    ancestor !== document.documentElement
  ) {
    const candidates = Array.from(
      ancestor.querySelectorAll(FOCUSABLE_SELECTOR),
    ).filter(
      (node): node is HTMLElement =>
        !statusEl.contains(node) &&
        !node.contains(statusEl) &&
        isFocusableCandidate(node),
    );

    if (candidates.length > 0) {
      const preceding = candidates.filter(
        (candidate) =>
          candidate.compareDocumentPosition(statusEl) ===
          Node.DOCUMENT_POSITION_FOLLOWING,
      );
      return preceding.at(-1) ?? candidates[0] ?? null;
    }

    ancestor = ancestor.parentElement;
  }

  return null;
}

export function useExperimentLaunchStatus(scopeKey: string | undefined) {
  const [launched, setLaunched] = useState<ScopedExperimentLaunch | null>(null);
  const resetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusElementRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const hasTriggerRef = useRef(false);
  const shouldRestoreTriggerFocusRef = useRef(false);
  const shouldFocusStatusOnMountRef = useRef(false);

  const clearResetTimer = () => {
    if (resetTimeoutRef.current !== null) {
      clearTimeout(resetTimeoutRef.current);
      resetTimeoutRef.current = null;
    }
  };

  const captureFocusBeforeHide = () => {
    shouldFocusStatusOnMountRef.current = false;
    const active = document.activeElement;
    const statusEl = statusElementRef.current;
    if (!(active instanceof Node) || statusEl === null) return;
    if (!statusEl.contains(active)) return;

    if (hasTriggerRef.current) {
      shouldRestoreTriggerFocusRef.current = true;
      return;
    }

    findNearestFocusableOutside(statusEl)?.focus();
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

  const setStatusRef = useCallback((node: HTMLDivElement | null) => {
    statusElementRef.current = node;
    if (node && shouldFocusStatusOnMountRef.current) {
      shouldFocusStatusOnMountRef.current = false;
      node.focus();
    }
  }, []);

  const setTriggerRef = useCallback((node: HTMLButtonElement | null) => {
    triggerRef.current = node;
    if (node) {
      hasTriggerRef.current = true;
    }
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

    if (statusElementRef.current?.isConnected) {
      event.preventDefault();
      shouldFocusStatusOnMountRef.current = false;
      statusElementRef.current.focus();
      return;
    }

    if (triggerRef.current?.isConnected) {
      event.preventDefault();
      triggerRef.current.focus();
    }
  };

  const markStarted = ({ label, href }: { label: string; href?: string }) => {
    shouldRestoreTriggerFocusRef.current = false;
    const active = document.activeElement;
    shouldFocusStatusOnMountRef.current =
      active instanceof Node &&
      triggerRef.current !== null &&
      triggerRef.current.contains(active);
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
    setStatusRef,
    setTriggerRef,
    onDialogCloseAutoFocus,
    markStarted,
    dismiss,
    onPauseReset,
    onResumeReset,
  };
}
