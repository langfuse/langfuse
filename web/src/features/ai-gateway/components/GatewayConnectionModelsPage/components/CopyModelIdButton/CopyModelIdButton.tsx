import { CopyIconButton } from "@/src/components/design-system/CopyIconButton/CopyIconButton";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";

export type CopyModelIdButtonProps = {
  connectionName: string;
  modelId: string;
};

/** Copies the `connectionName:modelId` slug, which routes to this exact credential. */
export function CopyModelIdButton({
  connectionName,
  modelId,
}: CopyModelIdButtonProps) {
  const slug = formatGatewayModelSlug(connectionName, modelId);

  return <CopyIconButton value={slug} tooltipLabel="Copy model ID" />;
}
