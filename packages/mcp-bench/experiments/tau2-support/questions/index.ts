import bestModelPerDomain from "./best-model-per-domain.ts";
import costByModelDomain from "./cost-by-model-domain.ts";
import countAirlineToolErrors from "./count-airline-tool-errors.ts";
import countDomainModel from "./count-domain-model.ts";
import countMaxSteps from "./count-max-steps.ts";
import expensiveFailureLastTool from "./expensive-failure-last-tool.ts";
import fullTextPhrase from "./full-text-phrase.ts";
import inconsistentSessions from "./inconsistent-sessions.ts";
import lookupGenerationUsage from "./lookup-generation-usage.ts";
import lookupToolSequence from "./lookup-tool-sequence.ts";
import lowestDbPassDomain from "./lowest-db-pass-domain.ts";
import meanRewardByModelDomain from "./mean-reward-by-model-domain.ts";
import mostToolCalls from "./most-tool-calls.ts";
import retailTasksMultiModel from "./retail-tasks-multi-model.ts";
import telecomTopFailingTool from "./telecom-top-failing-tool.ts";
import topOutputTokensModel from "./top-output-tokens-model.ts";

export const questions = [
  lookupToolSequence,
  lookupGenerationUsage,
  countDomainModel,
  countMaxSteps,
  countAirlineToolErrors,
  telecomTopFailingTool,
  costByModelDomain,
  topOutputTokensModel,
  mostToolCalls,
  meanRewardByModelDomain,
  lowestDbPassDomain,
  inconsistentSessions,
  fullTextPhrase,
  expensiveFailureLastTool,
  retailTasksMultiModel,
  bestModelPerDomain,
] as const;
