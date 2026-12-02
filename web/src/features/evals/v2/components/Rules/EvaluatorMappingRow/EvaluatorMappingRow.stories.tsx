import { type ComponentType, useState } from "react";
import preview from "../../../../../../../.storybook/preview";
import { createRuleSetupStore } from "@/src/features/evals/v2/stores/createRuleSetupStore";
import { RuleSetupStoreProvider } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";
import type { RuleDraft } from "@/src/features/evals/v2/types/rules";

import { EvaluatorMappingRow } from "./EvaluatorMappingRow";

const evaluatorId = "conciseness";
const defaultVariableMapping = [
  {
    templateVariable: "input",
    selectedColumnId: "input",
    jsonSelector: null,
  },
  {
    templateVariable: "output",
    selectedColumnId: "output",
    jsonSelector: null,
  },
];
const codeEvaluatorId = "exact-match";

function withRuleSetupStore(draft: RuleDraft) {
  return function WithRuleSetupStore(Story: ComponentType) {
    const [store] = useState(() => createRuleSetupStore(draft));
    return (
      <RuleSetupStoreProvider store={store}>
        <Story />
      </RuleSetupStoreProvider>
    );
  };
}

const meta = preview.meta({ component: EvaluatorMappingRow });

export const FullyMapped = meta.story({
  decorators: [
    withRuleSetupStore({
      name: "Rule",
      filter: [],
      sampling: 1,
      assignments: [
        {
          evaluatorId,
          evaluatorName: "Conciseness",
          evaluatorType: "LLM_AS_JUDGE",
          defaultVariableMapping,
          variableMapping: null,
        },
      ],
    }),
  ],
  args: {
    evaluatorId,
    evaluatorName: "Conciseness",
    evaluatorType: "LLM_AS_JUDGE",
    defaultVariableMapping,
    sampleObject: null,
    costEstimate: null,
  },
});

export const CodeEvaluator = meta.story({
  decorators: [
    withRuleSetupStore({
      name: "Experiment evaluators",
      filter: [],
      sampling: 1,
      assignments: [
        {
          evaluatorId: codeEvaluatorId,
          evaluatorName: "Exact Match",
          evaluatorType: "CODE",
          defaultVariableMapping,
          variableMapping: null,
        },
      ],
    }),
  ],
  args: {
    evaluatorId: codeEvaluatorId,
    evaluatorName: "Exact Match",
    evaluatorType: "CODE",
    defaultVariableMapping,
    sampleObject: {
      input: "What is the capital of Germany?",
      output: "Berlin",
    },
    costEstimate: null,
  },
});
