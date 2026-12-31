import { EvalTargetObject } from "@langfuse/shared";

export const RULE_IDLE_SECONDS_MIN = 60;

// Mirrors the server bounds, which live in a server-only module.
export const RULE_IDLE_TIME = {
  [EvalTargetObject.TRACE_TRANSCRIPT]: {
    label: "Project-level trace idle time",
    noun: "trace",
    setting: "traceIdleMs",
    maxSeconds: 3_600,
  },
  [EvalTargetObject.SESSION_TRANSCRIPT]: {
    label: "Project-level session idle time",
    noun: "session",
    setting: "sessionIdleMs",
    maxSeconds: 7_140,
  },
} as const;
