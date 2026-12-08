import { ArrowDownToLine, Plus, Split } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { GatewayPlaceholder } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayPlaceholder";
import { GATEWAY_MODELS_DOCS_URL } from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import { GatewayVirtualModelRoutingDiagram } from "./GatewayVirtualModelRoutingDiagram";

export type GatewayVirtualModelsEmptyStateProps = {
  onCreateVirtualModel: () => void;
};

/** Shown on the Virtual models tab until the organization creates its first virtual model. */
export function GatewayVirtualModelsEmptyState({
  onCreateVirtualModel,
}: GatewayVirtualModelsEmptyStateProps) {
  return (
    <GatewayPlaceholder.Frame
      title="No virtual models yet"
      description="Give callers one model name that splits traffic across models and falls back when a provider fails."
    >
      <GatewayPlaceholder.Actions>
        <Button
          variant="outline"
          text="How virtual models work"
          href={GATEWAY_MODELS_DOCS_URL}
        />
        <Button
          text="Create virtual model"
          icon={Plus}
          onClick={onCreateVirtualModel}
        />
      </GatewayPlaceholder.Actions>
      <GatewayPlaceholder.Diagram>
        <div className="mx-auto aspect-[470/160] w-full max-w-lg">
          <GatewayVirtualModelRoutingDiagram />
        </div>
      </GatewayPlaceholder.Diagram>
      <GatewayPlaceholder.Benefits>
        <GatewayPlaceholder.Benefit
          icon={Split}
          title="Load balancing"
          description="Split traffic across models by weight, e.g. 70% Claude, 30% GPT."
        />
        <GatewayPlaceholder.Benefit
          icon={ArrowDownToLine}
          title="Fallback"
          description="Try the next step when a model errors or is rate limited."
        />
      </GatewayPlaceholder.Benefits>
    </GatewayPlaceholder.Frame>
  );
}
