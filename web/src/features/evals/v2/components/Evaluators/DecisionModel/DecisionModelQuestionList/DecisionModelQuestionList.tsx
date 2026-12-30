import { cn } from "@/src/utils/tailwind";
import {
  DECISION_MODEL_LIMITS,
  DecisionModelQuestionType,
  EvalTargetObject,
} from "@langfuse/shared";
import { Sparkles } from "@langfuse/icons";

import { TextActionButton } from "@/src/components/TextActionButton/TextActionButton";
import { Button } from "@/src/components/ui/button";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { Label } from "@/src/components/ui/label";
import { SortableList } from "@/src/components/design-system/SortableList/SortableList";
import { DecisionModelQuestionCard } from "@/src/features/evals/v2/components/Evaluators/DecisionModel/DecisionModelQuestionCard/DecisionModelQuestionCard";
import { QUESTION_TYPE_COPY } from "@/src/features/evals/v2/components/Evaluators/DecisionModel/QuestionTypeSelector/QuestionTypeSelector";
import type { EvaluatorTargetObject } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import type {
  DecisionModelQuestionDraft,
  DecisionModelQuestionDraftErrors,
} from "@/src/features/evals/v2/types/decisionModel";

type QuestionExamples = Record<
  DecisionModelQuestionType,
  Omit<DecisionModelQuestionDraft, "id">
>;

const OBSERVATION_QUESTION_EXAMPLES: QuestionExamples = {
  [DecisionModelQuestionType.CHOICE]: {
    type: DecisionModelQuestionType.CHOICE,
    scoreName: "send_readiness",
    instructions: "Is `output` ready to send as an answer to `input`?",
    options: [
      {
        value: "ready",
        description: "Answers the request and states the next step.",
      },
      {
        value: "needs_revision",
        description: "Accurate but incomplete or unclear.",
      },
      {
        value: "unsafe",
        description: "Contradicts policy or invents information.",
      },
    ],
    levels: [],
    criteria: { true: "", false: "" },
  },
  [DecisionModelQuestionType.SCORE]: {
    type: DecisionModelQuestionType.SCORE,
    scoreName: "customer_frustration",
    instructions: "How frustrated is the customer in `input`?",
    options: [],
    levels: [
      { description: "Calm, just stating facts" },
      { description: "Frustrated but civil" },
      {
        description: "Very angry, strong language or threatening to leave",
      },
    ],
    criteria: { true: "", false: "" },
  },
  [DecisionModelQuestionType.NOUL]: {
    type: DecisionModelQuestionType.NOUL,
    scoreName: "refund_requested",
    instructions: "Does `input` request a refund?",
    options: [],
    levels: [],
    criteria: { true: "", false: "" },
  },
};

const TRACE_QUESTION_EXAMPLES: QuestionExamples = {
  [DecisionModelQuestionType.CHOICE]: {
    ...OBSERVATION_QUESTION_EXAMPLES[DecisionModelQuestionType.CHOICE],
    instructions: "Is the last reply in `messages` ready to send?",
  },
  [DecisionModelQuestionType.SCORE]: {
    ...OBSERVATION_QUESTION_EXAMPLES[DecisionModelQuestionType.SCORE],
    instructions: "How frustrated is the customer in `messages`?",
  },
  [DecisionModelQuestionType.NOUL]: {
    ...OBSERVATION_QUESTION_EXAMPLES[DecisionModelQuestionType.NOUL],
    instructions: "Does the customer request a refund in `messages`?",
  },
};

/** A session spans many turns, so its examples judge the conversation as a whole. */
const SESSION_QUESTION_EXAMPLES: QuestionExamples = {
  [DecisionModelQuestionType.CHOICE]: {
    type: DecisionModelQuestionType.CHOICE,
    scoreName: "session_outcome",
    instructions: "How does the conversation in `messages` end?",
    options: [
      {
        value: "resolved",
        description: "The customer's request is answered or completed.",
      },
      {
        value: "handed_off",
        description: "Passed to a human or another channel.",
      },
      {
        value: "abandoned",
        description: "The customer leaves without a resolution.",
      },
    ],
    levels: [],
    criteria: { true: "", false: "" },
  },
  [DecisionModelQuestionType.SCORE]: {
    ...OBSERVATION_QUESTION_EXAMPLES[DecisionModelQuestionType.SCORE],
    instructions: "How frustrated is the customer by the end of `messages`?",
  },
  [DecisionModelQuestionType.NOUL]: {
    type: DecisionModelQuestionType.NOUL,
    scoreName: "repeated_request",
    instructions: "Does the customer have to repeat a request in `messages`?",
    options: [],
    levels: [],
    criteria: { true: "", false: "" },
  },
};

/** Examples only reference the starter state keys of their test target. */
export const QUESTION_EXAMPLES: Record<
  EvaluatorTargetObject,
  QuestionExamples
> = {
  [EvalTargetObject.EVENT]: OBSERVATION_QUESTION_EXAMPLES,
  [EvalTargetObject.TRACE_TRANSCRIPT]: TRACE_QUESTION_EXAMPLES,
  [EvalTargetObject.SESSION_TRANSCRIPT]: SESSION_QUESTION_EXAMPLES,
};

/**
 * The ordered questions of a decision-model evaluator. Every question is
 * answered in the same call, so adding one costs only its own tokens; the
 * footer says so because that is the reason to use a decision model.
 */
export function DecisionModelQuestionList({
  questions,
  expandedId,
  stateKeys,
  errorsById = {},
  onExpandedChange,
  onChange,
  onAdd,
  onAddExample,
  onRemove,
  onReorder,
  examples = QUESTION_EXAMPLES[EvalTargetObject.EVENT],
}: {
  questions: DecisionModelQuestionDraft[];
  expandedId: string | null;
  stateKeys: string[];
  errorsById?: Record<string, DecisionModelQuestionDraftErrors>;
  onExpandedChange: (id: string | null) => void;
  onChange: (question: DecisionModelQuestionDraft) => void;
  onAdd: () => void;
  onAddExample: (type: DecisionModelQuestionType) => void;
  onRemove: (id: string) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  examples?: QuestionExamples;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="text-muted-foreground flex items-baseline gap-1.5 text-sm font-bold">
        <Label>Questions</Label>
        <InfoHint
          label="About questions"
          content="Each question is one snap judgment about the state and writes one score. All questions are answered in a single model call, so a second or tenth question costs only its own tokens."
        />
        {questions.length > 40 ? (
          <span className="text-xs leading-none font-normal">
            {questions.length} of {DECISION_MODEL_LIMITS.maxQuestions}
          </span>
        ) : null}
      </div>

      {questions.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-start gap-3 rounded-md border border-dashed p-4 text-sm">
          <p>
            No questions yet. Start from an example to see the shape of each
            type, or add a blank question.
          </p>
          <div className="flex flex-wrap gap-2">
            {Object.values(DecisionModelQuestionType).map((type) => {
              const copy = QUESTION_TYPE_COPY[type];
              return (
                <Button
                  key={type}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onAddExample(type)}
                >
                  <Sparkles size="base" color="default" __rawClassName="mr-1" />
                  {copy.label}: “{examples[type].instructions}”
                </Button>
              );
            })}
          </div>
        </div>
      ) : (
        <SortableList
          items={questions}
          getId={(question) => question.id}
          getLabel={(question, index) =>
            question.scoreName || `question ${index + 1}`
          }
          onReorder={onReorder}
          gap="md"
          renderItem={(question) => (
            <DecisionModelQuestionCard
              question={question}
              stateKeys={stateKeys}
              expanded={expandedId === question.id}
              onExpandedChange={(expanded) =>
                onExpandedChange(expanded ? question.id : null)
              }
              onChange={onChange}
              onRemove={
                questions.length > 1 ? () => onRemove(question.id) : null
              }
              errors={errorsById[question.id]}
            />
          )}
        />
      )}

      <div
        className={cn(
          "flex flex-wrap items-center gap-1.5",
          // Flush with the question cards, which sit after the drag handle.
          questions.length > 0 && "pl-6",
        )}
      >
        <TextActionButton text="Add question" onClick={onAdd} />
      </div>
    </div>
  );
}
