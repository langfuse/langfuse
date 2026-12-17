import { useMemo } from "react";
import { EvalTargetObject } from "@langfuse/shared";
import { useShallow } from "zustand/react/shallow";

import {
  DecisionModelQuestionList,
  QUESTION_EXAMPLES,
} from "@/src/features/evals/v2/components/Evaluators/DecisionModel/DecisionModelQuestionList/DecisionModelQuestionList";
import {
  createEmptyQuestion,
  getQuestionDraftErrors,
} from "@/src/features/evals/v2/fns/evaluators/decisionModelQuestions";
import type { EvaluatorTargetObject } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { safeRandomUUID } from "@/src/utils/safe-random-uuid";

/** The target's examples, unless they would name a missing state key. */
function questionExamples(
  targetObject: EvaluatorTargetObject,
  stateKeys: string[],
) {
  const hasMessages = stateKeys.includes("messages");
  if (targetObject === EvalTargetObject.TRACE_TRANSCRIPT) {
    return QUESTION_EXAMPLES[
      hasMessages ? EvalTargetObject.TRACE_TRANSCRIPT : EvalTargetObject.EVENT
    ];
  }
  const hasInputOrOutput =
    stateKeys.includes("input") || stateKeys.includes("output");
  return QUESTION_EXAMPLES[
    !hasInputOrOutput && hasMessages
      ? EvalTargetObject.TRACE_TRANSCRIPT
      : EvalTargetObject.EVENT
  ];
}

export function DecisionModelQuestionsEditor() {
  const state = useEvaluatorSetupStore(
    useShallow((state) => ({
      questions: state.questions,
      expandedQuestionId: state.expandedQuestionId,
      stateKeys: state.stateKeys,
      targetObject: state.targetObject,
      actions: state.actions,
    })),
  );
  const examples = questionExamples(state.targetObject, state.stateKeys);
  const errorsById = useMemo(() => {
    const errors = getQuestionDraftErrors(state.questions);
    for (const question of state.questions) {
      if (!question.instructions && !question.scoreName) {
        delete errors[question.id];
      }
    }
    return errors;
  }, [state.questions]);

  return (
    <DecisionModelQuestionList
      questions={state.questions}
      expandedId={state.expandedQuestionId}
      stateKeys={state.stateKeys}
      errorsById={errorsById}
      onExpandedChange={state.actions.setExpandedQuestionId}
      onChange={state.actions.setQuestion}
      onAdd={() => state.actions.addQuestion(createEmptyQuestion())}
      examples={examples}
      onAddExample={(type) =>
        state.actions.addQuestion({
          id: safeRandomUUID(),
          ...examples[type],
        })
      }
      onRemove={state.actions.removeQuestion}
      onReorder={state.actions.reorderQuestion}
    />
  );
}
