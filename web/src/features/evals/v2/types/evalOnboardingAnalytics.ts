import type { EvalTemplateType } from "@langfuse/shared";
import type { EvaluatorFilterExperience } from "@/src/features/evals/v2/types/evaluatorFilterExperience";
import type { EvaluatorTargetObject } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import type { TraceTranscriptUnavailableReason } from "@/src/features/evals/v2/hooks/useEvaluatorTraceSample";
import type { RuleTargetObject } from "@/src/features/evals/v2/types/rules";

// Funnel for creating an evaluator: gallery -> setup page -> saved dialog.
// Metadata only — enums, counts, lengths, booleans and Langfuse-owned template
// or section keys. Never search text, prompt content, evaluator/rule names,
// filter values or custom template ids.

type EvaluatorContext = { evaluatorType: EvalTemplateType };
// Setup page events also carry the selected test target.
type SetupContext = EvaluatorContext & {
  targetObject: EvaluatorTargetObject;
};

type ExecutionPath = "test_filters" | "existing_rule" | "new_rule";

type Execution = {
  executionPath: ExecutionPath;
  hasBackfill: boolean;
  // Unknown for a rule created in the rule editor.
  samplingPercent?: number;
};

type TemplateSelection = EvaluatorContext & {
  managedTemplateKey?: string;
  isCustomTemplate: boolean;
};

type OnboardingStep =
  | (EvaluatorContext & {
      stepName: "new_from_scratch_selected";
      surface: "gallery";
    })
  | (TemplateSelection & {
      stepName: "suggestion_selected";
      surface: "gallery" | "empty_state";
    })
  | (TemplateSelection & {
      stepName: "template_selected";
      surface: "gallery";
      sectionKey: string;
    })
  | (SetupContext & {
      stepName: "model_selected";
      modelMode: "default" | "custom";
    })
  | (SetupContext & { stepName: "score_output_modified" })
  | (SetupContext & {
      stepName: "variable_mapping_updated";
      method: "tree" | "json_path";
    })
  | (SetupContext & { stepName: "evaluator_name_updated" })
  | (SetupContext & {
      stepName: "evaluator_filter_changed";
      filterExperience: EvaluatorFilterExperience;
      filterCount: number;
    })
  | (SetupContext & { stepName: "evaluator_tested" })
  | (SetupContext & { stepName: "evaluator_saved"; isBlocked: boolean })
  | (SetupContext & Execution & { stepName: "execute" });

export type EvalOnboardingEventMap = {
  "eval:onboarding_started": {
    entryPoint:
      | "new_evaluator_button"
      | "empty_state_starting_point"
      | "empty_state_browse_templates"
      | "clone_evaluator"
      | "batch_evaluation";
    hasExistingEvaluators?: boolean;
  };
  // Fires at most once per step and setup attempt; the interaction events
  // below fire on every action.
  "eval:onboarding_step_completed": OnboardingStep;
  "eval:onboarding_completed": SetupContext & Execution;
  "eval:onboarding_gallery_searched": { queryLength: number };
  "eval:onboarding_gallery_section_selected": { sectionKey: string };
  "eval:onboarding_evaluator_type_changed": SetupContext & {
    previousEvaluatorType: EvalTemplateType;
  };
  "eval:onboarding_preview_toggled": SetupContext & { isEnabled: boolean };
  "eval:onboarding_sample_observation_previewed": SetupContext;
  // `message_edited` (content or role, typed) fires once per setup attempt;
  // adding, removing and reordering messages fire on every action.
  "eval:onboarding_prompt_modified": SetupContext & {
    modification:
      | "message_edited"
      | "message_added"
      | "message_removed"
      | "messages_reordered";
  };
  "eval:onboarding_llm_connection_tab_opened": SetupContext;
  "eval:onboarding_model_picker_opened": SetupContext;
  "eval:onboarding_model_changed": SetupContext & {
    modelMode: "default" | "custom";
  };
  "eval:onboarding_ai_generate_requested": SetupContext & {
    field: "name" | "description";
  };
  // Once per setup attempt: the slider reports every drag tick. The final
  // value is on `eval:onboarding_completed`.
  "eval:onboarding_sampling_changed": SetupContext;
  "eval:onboarding_historic_eval_toggled": SetupContext & {
    isEnabled: boolean;
  };
  "eval:onboarding_scope_changed": SetupContext & {
    scope: "test_filters" | "different_scope";
  };
  "eval:onboarding_create_rule_opened": SetupContext;
  "eval:onboarding_execution_skipped": SetupContext & {
    method: "skip_button" | "dialog_dismissed" | "rule_editor_closed";
  };
};

type TraceSample = { reason: TraceTranscriptUnavailableReason };

// Trace evaluation friction, in setup and in every rule editor. Never a trace
// id, evaluator name or mapping.
export type EvalTargetEventMap = {
  "evaluators:test_target_changed": SetupContext & { isEditing: boolean };
  // Once per sample trace per mount.
  "evaluators:trace_sample_unavailable":
    | (TraceSample & EvaluatorContext & { surface: "evaluator_setup" })
    | (TraceSample & { surface: "rule_dialog" });
  "evaluators:trace_sample_docs_click": TraceSample & {
    surface: "evaluator_setup";
  };
  // Once per evaluator per dialog. `targetObject` is the rule's target.
  "evaluation_rules:target_mismatch_shown": EvaluatorContext & {
    targetObject: RuleTargetObject;
    isBlocking: boolean;
    surface: "create_rule" | "edit_rule" | "experiment" | "batch_run";
  };
};
