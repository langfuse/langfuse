import { agentGraphScenario } from "./agent-graph";
import { agentScopeScenario } from "./agent-scope";
import { agentTimelineScenario } from "./agent-timeline";
import { agentsMvpScenario } from "./agents-mvp";
import { agentsMvpApiScenario } from "./agents-mvp-api";
import { annotationQueueScenario } from "./annotation-queue";
import { assistantSkillsScenario } from "./assistant-skills";
import { customModelsScenario } from "./custom-models";
import { deepChainScenario } from "./deep-chain";
import { docsDemoDatasetsScenario } from "./docs-demo-datasets";
import { docsDemoEvalsScenario } from "./docs-demo-evals";
import { docsDemoProjectScenario } from "./docs-demo-project";
import { docsDemoPromptUsageScenario } from "./docs-demo-prompt-usage";
import { docsDemoPromptsScenario } from "./docs-demo-prompts";
import { docsDemoTracesScenario } from "./docs-demo-traces";
import { docsDemoTrafficScenario } from "./docs-demo-traffic";
import { evaluatorGalleryScenario } from "./evaluator-gallery";
import { experimentFiltersScenario } from "./experiment-filters";
import { experimentIoScenario } from "./experiment-io";
import { gatewayBudgetsScenario } from "./gateway-budgets";
import { gatewayGuardrailsScenario } from "./gateway-guardrails";
import { gatewayTrafficScenario } from "./gateway-traffic";
import { filterVarietyScenario } from "./filter-variety";
import { incidentSessionScenario } from "./incident-session";
import { longSessionScenario } from "./long-session";
import { manyTracesScenario } from "./many-traces";
import { outlierTrafficScenario } from "./outlier-traffic";
import { scoreDistributionsScenario } from "./score-distributions";
import { scoredTracesScenario } from "./scored-traces";
import { sessionShapesScenario } from "./session-shapes";
import { sessionThreadsScenario } from "./session-threads";
import { sessionVarietyScenario } from "./session-variety";
import { supportAgentScenario } from "./support-agent";
import { timelineAnnotatedScenario } from "./timeline-annotated";
import { timelineShapesScenario } from "./timeline-shapes";
import { topicsScenario } from "./topics";
import { topicsMapScenario } from "./topics-map";
import { topicsGroupsScenario } from "./topics-groups";
import { traceTreeScenario } from "./trace-tree";
import { ScenarioDefinition } from "./types";

/**
 * Scenario registry. Names are part of the CLI contract — additive only.
 */
export const scenarios: Record<string, ScenarioDefinition> = {
  "trace-tree": traceTreeScenario,
  "agent-timeline": agentTimelineScenario,
  "agent-graph": agentGraphScenario,
  "agent-scope": agentScopeScenario,
  "agents-mvp": agentsMvpScenario,
  "agents-mvp-api": agentsMvpApiScenario,
  "assistant-skills": assistantSkillsScenario,
  "deep-chain": deepChainScenario,
  "docs-demo-datasets": docsDemoDatasetsScenario,
  "docs-demo-evals": docsDemoEvalsScenario,
  "docs-demo-project": docsDemoProjectScenario,
  "docs-demo-prompt-usage": docsDemoPromptUsageScenario,
  "docs-demo-prompts": docsDemoPromptsScenario,
  "docs-demo-traces": docsDemoTracesScenario,
  "docs-demo-traffic": docsDemoTrafficScenario,
  "evaluator-gallery": evaluatorGalleryScenario,
  "experiment-io": experimentIoScenario,
  "experiment-filters": experimentFiltersScenario,
  "gateway-budgets": gatewayBudgetsScenario,
  "gateway-guardrails": gatewayGuardrailsScenario,
  "gateway-traffic": gatewayTrafficScenario,
  "long-session": longSessionScenario,
  "many-traces": manyTracesScenario,
  "filter-variety": filterVarietyScenario,
  "outlier-traffic": outlierTrafficScenario,
  "score-distributions": scoreDistributionsScenario,
  "scored-traces": scoredTracesScenario,
  "session-shapes": sessionShapesScenario,
  "session-threads": sessionThreadsScenario,
  "session-variety": sessionVarietyScenario,
  "annotation-queue": annotationQueueScenario,
  "custom-models": customModelsScenario,
  "support-agent": supportAgentScenario,
  "incident-session": incidentSessionScenario,
  "timeline-annotated": timelineAnnotatedScenario,
  "timeline-shapes": timelineShapesScenario,
  topics: topicsScenario,
  "topics-map": topicsMapScenario,
  "topics-groups": topicsGroupsScenario,
};

export * from "./types";
