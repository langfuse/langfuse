import {
  IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES,
  type InAppAgentLangfuseMcpToolName,
} from "@langfuse/shared/in-app-agent";
import type { ProjectScope } from "@langfuse/shared";
import { formatApprovedToolLabel } from "./formatApprovedToolLabel";

const SCOPE_DOMAIN_LABELS = {
  "scores:save": "Scores",
  "scoreConfigs:CUD": "Score configs",
  "datasets:CUD": "Datasets",
  "annotationQueues:CUD": "Annotation queues",
  "annotationQueueAssignments:CUD": "Annotation queues",
  "comments:CUD": "Comments",
  "prompts:CUD": "Prompts",
  "skills:CUD": "Skills",
  "evaluator:CUD": "Evaluations",
  "evaluationRule:CUD": "Evaluations",
  "evalDefaultModel:CUD": "Evaluations",
  "dashboards:CUD": "Dashboards",
  "reports:CUD": "Reports",
  "topics:CUD": "Topics",
  "models:CUD": "Models",
  "integrations:CRUD": "Integrations",
  "project:read": "Feedback",
} as const satisfies Partial<Record<ProjectScope, string>>;

const DOMAIN_ORDER = [
  "Scores",
  "Score configs",
  "Datasets",
  "Annotation queues",
  "Comments",
  "Prompts",
  "Skills",
  "Evaluations",
  "Dashboards",
  "Reports",
  "Topics",
  "Models",
  "Integrations",
  "Feedback",
  "Other",
] as const;

export type ApprovedToolGroup = {
  domain: string;
  tools: {
    name: InAppAgentLangfuseMcpToolName;
    label: string;
  }[];
};

function getToolDomain(toolName: InAppAgentLangfuseMcpToolName): string {
  const { scope } = IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES[toolName];
  return scope in SCOPE_DOMAIN_LABELS
    ? SCOPE_DOMAIN_LABELS[scope as keyof typeof SCOPE_DOMAIN_LABELS]
    : "Other";
}

export function groupApprovedTools(
  tools: readonly InAppAgentLangfuseMcpToolName[],
): ApprovedToolGroup[] {
  const byDomain = new Map<string, ApprovedToolGroup["tools"]>();

  for (const name of tools) {
    const domain = getToolDomain(name);
    const list = byDomain.get(domain) ?? [];
    list.push({ name, label: formatApprovedToolLabel(name) });
    byDomain.set(domain, list);
  }

  return DOMAIN_ORDER.flatMap((domain) => {
    const domainTools = byDomain.get(domain);
    if (!domainTools || domainTools.length === 0) {
      return [];
    }
    return [
      {
        domain,
        tools: [...domainTools].sort((a, b) => a.label.localeCompare(b.label)),
      },
    ];
  });
}
