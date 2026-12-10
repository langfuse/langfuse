import type { ComponentProps } from "react";

import { GatewayApiKeyDialog } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/GatewayApiKeyDialog/GatewayApiKeyDialog";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { useGatewayEnabledModels } from "@/src/features/ai-gateway/hooks/useGatewayEnabledModels";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";

type ConnectedGatewayApiKeyDialogProps = Omit<
  ComponentProps<typeof GatewayApiKeyDialog>,
  "enabledModels" | "spendBudgetUnavailableReason" | "modelsHref"
> & {
  organizationId: string;
  /** The dialog controller keeps closed content mounted, so queries also wait for this. */
  isOpen: boolean;
};

/**
 * Loads the enabled models for the preview only while the dialog is open, and
 * only for members who may see them. Spend budgets are counted from recorded
 * gateway requests, so they cannot be set while requests are not recorded.
 */
export function ConnectedGatewayApiKeyDialog({
  organizationId,
  isOpen,
  ...props
}: ConnectedGatewayApiKeyDialogProps) {
  const { canManageGateway, showModels, spendBudgetUnavailableReason } =
    useGatewaySettingsAccess(organizationId);
  const enabledModels = useGatewayEnabledModels(organizationId, {
    enabled: showModels && isOpen,
    filterByViewerPolicies: !canManageGateway,
  });

  return (
    <GatewayApiKeyDialog
      {...props}
      enabledModels={showModels ? enabledModels : undefined}
      spendBudgetUnavailableReason={spendBudgetUnavailableReason}
      modelsHref={
        canManageGateway
          ? buildGatewayPagePath(organizationId, GATEWAY_PAGE_SLUGS.models)
          : undefined
      }
    />
  );
}
