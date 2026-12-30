import preview from "../../../../../../../.storybook/preview";
import { fn } from "storybook/test";
import { EvaluatorBlockedBanner } from "./EvaluatorBlockedBanner";

const meta = preview.meta({ component: EvaluatorBlockedBanner });

export const MissingConnection = meta.story({
  args: {
    projectId: "project-1",
    blockedAt: new Date("2026-08-17T08:00:00Z"),
    blockReason: "LLM_CONNECTION_MISSING",
    blockMessage:
      "Evaluator paused: no LLM connection found for the provider used by this evaluator. Add or restore the LLM connection, then reactivate it.",
    canReactivate: true,
    reactivationPending: false,
    onReactivate: fn(),
  },
});

export const MissingDefaultModel = meta.story({
  args: {
    projectId: "project-1",
    blockedAt: new Date("2026-08-17T08:00:00Z"),
    blockReason: "DEFAULT_EVAL_MODEL_MISSING",
    blockMessage:
      "Evaluator paused: no default evaluation model is configured. Set a default evaluation model or update the evaluator, then reactivate it.",
    canReactivate: true,
    reactivationPending: false,
    onReactivate: fn(),
  },
});

/** Evaluators paused before messages were persisted retain a useful fallback. */
export const WithoutStoredReason = meta.story({
  args: {
    projectId: "project-1",
    blockedAt: new Date("2026-08-17T08:00:00Z"),
    blockReason: null,
    blockMessage: null,
    canReactivate: true,
    reactivationPending: false,
    onReactivate: fn(),
  },
});

export const Reactivating = meta.story({
  args: {
    projectId: "project-1",
    blockedAt: new Date("2026-08-17T08:00:00Z"),
    blockReason: "EVAL_MODEL_CONFIG_INVALID",
    blockMessage:
      "Evaluator paused: no valid evaluation model is configured. Update the evaluator or default evaluation model, then reactivate it.",
    canReactivate: true,
    reactivationPending: true,
    onReactivate: fn(),
  },
});

export const ReactivationFailed = meta.story({
  args: {
    projectId: "project-1",
    blockedAt: new Date("2026-08-17T08:00:00Z"),
    blockReason: "DEFAULT_EVAL_MODEL_MISSING",
    blockMessage:
      "Evaluator paused: no default evaluation model is configured. Set a default evaluation model or update the evaluator, then reactivate it.",
    canReactivate: true,
    reactivationPending: false,
    reactivationError:
      "Couldn't reactivate this evaluator because no model is configured. Select a model or set a project default evaluation model, then try again.",
    onReactivate: fn(),
  },
});

export const CodeEvaluatorReactivationDisabled = meta.story({
  args: {
    projectId: "project-1",
    blockedAt: new Date("2026-08-17T08:00:00Z"),
    blockReason: "EVAL_MODEL_CONFIG_INVALID",
    blockMessage: "This evaluator is paused until its configuration is fixed.",
    canReactivate: true,
    reactivationPending: false,
    reactivationDisabledReason:
      "Code evaluators can't be reactivated with a model test. Update and save the evaluator instead.",
    onReactivate: fn(),
  },
});
