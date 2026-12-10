import {
  CircleDollarSign,
  Code,
  Gauge,
  KeyRound,
  ShieldAlert,
  ShieldCheck,
  TextAlignStart,
  Users,
} from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { GatewayTrafficDiagram } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayTrafficDiagram";
import { GatewayPlaceholder } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayPlaceholder";

export type GatewayAnalyticsNoKeysEmptyStateProps = {
  gatewayKeysHref: string;
  docsHref: string;
};

/** Overview before any gateway key exists: what to do next and what the gateway adds. */
export function GatewayAnalyticsNoKeysEmptyState({
  gatewayKeysHref,
  docsHref,
}: GatewayAnalyticsNoKeysEmptyStateProps) {
  return (
    <GatewayPlaceholder.Frame
      title="Send your first request"
      description="Cost and usage show up here once requests go through the AI Gateway. Add a gateway key, then point your LLM client at the gateway."
    >
      <GatewayPlaceholder.Actions>
        <Button variant="outline" text="Read the docs" href={docsHref} />
        <Button text="Add gateway key" icon={KeyRound} href={gatewayKeysHref} />
      </GatewayPlaceholder.Actions>
      <GatewayTrafficDiagram />
      <GatewayPlaceholder.Benefits>
        <GatewayPlaceholder.Benefit
          icon={KeyRound}
          title="One key for every provider"
          description="Use one key for Anthropic, OpenAI, Google, Bedrock, Azure and more."
        />
        <GatewayPlaceholder.Benefit
          icon={CircleDollarSign}
          title="Spend tracking"
          description="Track spend by person, team, and key."
        />
        <GatewayPlaceholder.Benefit
          icon={ShieldCheck}
          title="Model access"
          description="Approve models for the whole company, then narrow access by group, user, or key."
        />
        <GatewayPlaceholder.Benefit
          icon={TextAlignStart}
          title="Full traces"
          description="Record full traces, not just token counts."
        />
        <GatewayPlaceholder.Benefit
          icon={Gauge}
          title="Budgets"
          description="Cap spend per key, user, group, or organization, with warnings before the limit."
        />
        <GatewayPlaceholder.Benefit
          icon={ShieldAlert}
          title="Guardrails"
          description="Block, redact, or log PII and secrets in requests and responses."
        />
        <GatewayPlaceholder.Benefit
          icon={Users}
          title="Group policies"
          description="Assign budgets, guardrails, and model access to groups, synced from your identity provider with SCIM."
        />
        <GatewayPlaceholder.Benefit
          icon={Code}
          title="More endpoints"
          description="Embeddings and decision-model APIs, plus a custom base URL for your own proxy."
        />
      </GatewayPlaceholder.Benefits>
    </GatewayPlaceholder.Frame>
  );
}
