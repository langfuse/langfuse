import { useEffect, useRef, useState } from "react";

const EXPERIMENT_LAUNCH_RESET_MS = 12_000;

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
  const launchedRef = useRef<ScopedExperimentLaunch | null>(null);
  const isResetPausedRef = useRef(false);
  const resetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearResetTimer = () => {
    if (resetTimeoutRef.current !== null) {
      clearTimeout(resetTimeoutRef.current);
      resetTimeoutRef.current = null;
    }
  };

  const updateLaunched = (next: ScopedExperimentLaunch | null) => {
    launchedRef.current = next;
    setLaunched(next);
  };

  const scheduleResetTimer = () => {
    clearResetTimer();
    resetTimeoutRef.current = setTimeout(() => {
      resetTimeoutRef.current = null;
      updateLaunched(null);
    }, EXPERIMENT_LAUNCH_RESET_MS);
  };

  useEffect(() => {
    return () => {
      clearResetTimer();
    };
  }, []);

  const markStarted = ({ label, href }: { label: string; href?: string }) => {
    isResetPausedRef.current = false;
    updateLaunched({ scopeKey, label, href });
    scheduleResetTimer();
  };

  const dismiss = () => {
    isResetPausedRef.current = false;
    clearResetTimer();
    updateLaunched(null);
  };

  const onPauseReset = () => {
    isResetPausedRef.current = true;
    clearResetTimer();
  };

  const onResumeReset = () => {
    isResetPausedRef.current = false;
    if (
      launchedRef.current !== null &&
      launchedRef.current.scopeKey === scopeKey
    ) {
      scheduleResetTimer();
    }
  };

  const status: ExperimentLaunchState =
    launched !== null && launched.scopeKey === scopeKey
      ? { kind: "started", label: launched.label, href: launched.href }
      : { kind: "idle" };

  return {
    status,
    markStarted,
    dismiss,
    onPauseReset,
    onResumeReset,
  };
}
