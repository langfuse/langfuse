import { useEffect, useRef, useState } from "react";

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

  const clearResetTimer = () => {
    if (resetTimeoutRef.current !== null) {
      clearTimeout(resetTimeoutRef.current);
      resetTimeoutRef.current = null;
    }
  };

  const scheduleResetTimer = () => {
    clearResetTimer();
    resetTimeoutRef.current = setTimeout(() => {
      resetTimeoutRef.current = null;
      setLaunched(null);
    }, EXPERIMENT_LAUNCH_RESET_MS);
  };

  useEffect(() => {
    return () => {
      clearResetTimer();
    };
  }, []);

  const markStarted = ({ label, href }: { label: string; href?: string }) => {
    setLaunched({ scopeKey, label, href });
    scheduleResetTimer();
  };

  const dismiss = () => {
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
    markStarted,
    dismiss,
    onPauseReset,
    onResumeReset,
  };
}
