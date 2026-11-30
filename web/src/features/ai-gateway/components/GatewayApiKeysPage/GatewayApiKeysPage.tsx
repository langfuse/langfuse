import { Button } from "@/src/components/design-system/Button/Button";
import { Skeleton } from "@/src/components/ui/skeleton";
import { ConnectedGatewayNotSetUpNotice } from "@/src/features/ai-gateway/components/GatewayNotSetUpNotice/ConnectedGatewayNotSetUpNotice";
import { GatewayBudgetExceededBanner } from "@/src/features/ai-gateway/components/GatewayBudgetExceededBanner/GatewayBudgetExceededBanner";
import { GATEWAY_API_KEYS_DOCS_URL } from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import { useGatewayExceededBudgetStatus } from "@/src/features/ai-gateway/hooks/useGatewayExceededBudgetStatus";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { CreateGatewayApiKeyDialogController } from "@/src/features/ai-gateway/components/CreateGatewayApiKeyDialogController/CreateGatewayApiKeyDialogController";
import { ConnectedGatewayCreateFirstKeyPlaceholder } from "@/src/features/ai-gateway/components/GatewayCreateFirstKeyPlaceholder/ConnectedGatewayCreateFirstKeyPlaceholder";
import { ConnectedGatewayApiKeysTable } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/GatewayApiKeysTable/ConnectedGatewayApiKeysTable";

export function GatewayApiKeysPage({
  organizationId,
}: {
  organizationId: string;
}) {
  const { canManageGateway, isIngestionConfigured, isSetupStatusPending } =
    useGatewaySettingsAccess(organizationId);
  const exceededBudget = useGatewayExceededBudgetStatus(organizationId);

  if (isSetupStatusPending) {
    return <ApiKeysSkeleton />;
  }
  /** Managers are redirected to Setup by the settings route. */
  if (!canManageGateway && isIngestionConfigured === false) {
    return <ConnectedGatewayNotSetUpNotice />;
  }
  const description = (
    <p className="text-muted-foreground text-sm">
      {canManageGateway
        ? "Gateway keys authenticate requests to the AI Gateway only. User keys are revoked when their owner leaves the organization; service account keys keep working."
        : "Your gateway keys authenticate requests to the AI Gateway only. They are revoked when you leave the organization or lose gateway access."}{" "}
      <Button
        variant="text"
        text="How gateway keys work"
        href={GATEWAY_API_KEYS_DOCS_URL}
      />
    </p>
  );
  // Above the table, so the new key's dialog stays open when the placeholder gives way.
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {exceededBudget ? (
        <GatewayBudgetExceededBanner
          organizationId={organizationId}
          page="apiKeys"
          canManageGateway={exceededBudget.canManageGateway}
          exceeded={exceededBudget.exceeded}
        />
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col">
        <CreateGatewayApiKeyDialogController organizationId={organizationId}>
          {({ openDialog }) => (
            <ConnectedGatewayApiKeysTable
              key={organizationId}
              organizationId={organizationId}
              description={description}
              onCreateKey={openDialog}
              emptyState={
                canManageGateway ? undefined : (
                  <ConnectedGatewayCreateFirstKeyPlaceholder
                    organizationId={organizationId}
                    onCreateKey={openDialog}
                  />
                )
              }
            />
          )}
        </CreateGatewayApiKeyDialogController>
      </div>
    </div>
  );
}

function ApiKeysSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-7 w-48" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}
