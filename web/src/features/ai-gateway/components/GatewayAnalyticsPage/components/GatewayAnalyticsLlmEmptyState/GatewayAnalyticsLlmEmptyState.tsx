import {
  CircleDollarSign,
  Code,
  Gauge,
  KeyRound,
  Plus,
  ShieldAlert,
  ShieldCheck,
  TextAlignStart,
  Users,
} from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { GatewayTrafficDiagram } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayTrafficDiagram";
import { GatewayPlaceholder } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayPlaceholder";

export type GatewayAnalyticsLlmEmptyStateProps = {
  docsHref: string;
} & (
  | { variant: "noConnections"; onAddConnection: () => void }
  | { variant: "noConnectionsReadOnly" }
  | { variant: "noKeys"; onCreateKey: () => void }
);

const DESCRIPTIONS: Record<
  GatewayAnalyticsLlmEmptyStateProps["variant"],
  string
> = {
  noConnections:
    "Cost and usage show up here once requests go through the AI Gateway. Add a provider connection, then create a gateway key.",
  noConnectionsReadOnly:
    "Cost and usage show up here once requests go through the AI Gateway. Ask your organization admin to add a provider connection.",
  noKeys:
    "Cost and usage show up here once requests go through the AI Gateway. Add a gateway key, then point your LLM client at the gateway.",
};

/** Overview LLM tab before any provider connection or gateway key exists: what to do next and what the gateway adds. */
export function GatewayAnalyticsLlmEmptyState(
  props: GatewayAnalyticsLlmEmptyStateProps,
) {
  return (
    <GatewayPlaceholder.Frame
      title="Send your first request"
      description={DESCRIPTIONS[props.variant]}
    >
      <GatewayPlaceholder.Actions>
        <Button variant="outline" text="Read the docs" href={props.docsHref} />
        {props.variant !== "noConnectionsReadOnly" && (
          <PrimaryAction props={props} />
        )}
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

function PrimaryAction({
  props,
}: {
  props: Exclude<
    GatewayAnalyticsLlmEmptyStateProps,
    { variant: "noConnectionsReadOnly" }
  >;
}) {
  switch (props.variant) {
    case "noConnections":
      return (
        <Button
          text="Add connection"
          icon={Plus}
          onClick={props.onAddConnection}
        />
      );
    case "noKeys":
      return (
        <Button
          text="Add gateway key"
          icon={Plus}
          onClick={props.onCreateKey}
        />
      );
  }
}
