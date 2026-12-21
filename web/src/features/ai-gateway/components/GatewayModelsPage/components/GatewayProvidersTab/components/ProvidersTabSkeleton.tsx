import { GatewayProviderCardGrid } from "./GatewayProviderCardGrid";

export function ProvidersTabSkeleton() {
  return (
    <div
      className="flex flex-col gap-4"
      data-testid="gateway-providers-loading"
    >
      <div className="bg-skeleton h-7 w-56 rounded-md" />
      <GatewayProviderCardGrid>
        <div className="bg-skeleton h-40 w-full rounded-md" />
        <div className="bg-skeleton h-40 w-full rounded-md" />
        <div className="bg-skeleton h-40 w-full rounded-md" />
      </GatewayProviderCardGrid>
    </div>
  );
}
