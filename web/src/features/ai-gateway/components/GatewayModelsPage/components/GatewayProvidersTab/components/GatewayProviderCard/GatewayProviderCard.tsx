import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight, TriangleAlert } from "@langfuse/icons";

import { GatewayProviderMark } from "@/src/features/ai-gateway/components/GatewayProviderMark";
import type { GatewayModelCount } from "@/src/features/ai-gateway/components/GatewayModelsPage/types/gatewayModelCount";
import { providerLabels } from "@/src/features/ai-gateway/constants/providerLabels";
import type {
  GatewayConnection,
  GatewayProvider,
} from "@/src/features/ai-gateway/types/gatewayProvider";
import { cn } from "@/src/utils/tailwind";
import { describeGatewayModelCount } from "./fns/describeGatewayModelCount";

export type GatewayProviderCardProps = {
  name: string;
  provider: GatewayProvider;
  modelCount: GatewayModelCount | "loading" | undefined;
  /** Enabled models without a matching organization or Langfuse price. */
  unpricedModelCount?: number;
  /** Filtered Models tab URL showing models without a price for this connection. */
  unpricedModelsHref?: string;
  modelsHref: string;
  /** Managers only; a rejected credential replaces the model count. */
  status?: GatewayConnection["status"];
  /** The masked credential; managers only. */
  credential?: string;
  /** Label shown beside `credential`; defaults to `"API key"`. */
  credentialLabel?: string;
  /** Header actions, top-right; managers only. */
  actions?: ReactNode;
};

export function GatewayProviderCard({
  name,
  provider,
  modelCount,
  unpricedModelCount,
  unpricedModelsHref,
  modelsHref,
  status,
  credential,
  credentialLabel = "API key",
  actions,
}: GatewayProviderCardProps) {
  const showUnpricedWarning =
    status !== "ERROR" &&
    unpricedModelCount !== undefined &&
    unpricedModelCount > 0;

  return (
    <article
      aria-label={name}
      className="ph-no-capture bg-background flex flex-col rounded-lg border"
    >
      <div className="flex items-center gap-3 p-4 pb-3">
        <GatewayProviderMark provider={provider} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="truncate text-sm font-bold" title={name}>
            {name}
          </h3>
          <p className="text-muted-foreground text-xs">
            {providerLabels[provider]}
          </p>
        </div>
        {actions ? (
          <div className="-mt-1.5 -mr-1.5 flex shrink-0 items-center gap-0.5 self-start">
            {actions}
          </div>
        ) : null}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 px-4 pb-4 text-sm">
        {credential !== undefined ? (
          <>
            <dt className="text-muted-foreground">{credentialLabel}</dt>
            <dd className="ph-no-capture truncate font-mono" title={credential}>
              {credential}
            </dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">Models</dt>
        <dd className={cn(status === "ERROR" && "text-destructive")}>
          {describeGatewayModelCount(modelCount, status)}
        </dd>
      </dl>
      <GatewayProviderCardFooter
        modelsHref={modelsHref}
        unpricedModelCount={
          showUnpricedWarning ? unpricedModelCount : undefined
        }
        unpricedModelsHref={
          showUnpricedWarning ? unpricedModelsHref : undefined
        }
      />
    </article>
  );
}

function GatewayProviderCardFooter({
  modelsHref,
  unpricedModelCount,
  unpricedModelsHref,
}: {
  modelsHref: string;
  unpricedModelCount: number | undefined;
  unpricedModelsHref: string | undefined;
}) {
  if (unpricedModelCount !== undefined && unpricedModelsHref !== undefined) {
    return (
      <div className="hover:bg-accent/50 relative mt-auto flex min-h-11 items-center justify-between gap-2 rounded-b-lg border-t px-4 py-1.5 text-sm transition-colors">
        <Link
          href={modelsHref}
          className="hover:text-foreground focus-visible:ring-ring after:absolute after:inset-0 after:rounded-b-lg focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset"
        >
          View models
        </Link>
        <span className="flex items-center gap-2">
          <Link
            href={unpricedModelsHref}
            className="text-dark-yellow focus-visible:ring-ring relative z-1 inline-flex items-center gap-1 rounded-sm text-xs transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:outline-hidden"
          >
            <TriangleAlert size="sm" color="inherit" aria-hidden />
            <span className="underline underline-offset-2">
              {unpricedModelCount} without price
            </span>
          </Link>
          <ArrowUpRight size="sm" aria-hidden />
        </span>
      </div>
    );
  }

  return (
    <Link
      href={modelsHref}
      className="hover:bg-accent/50 hover:text-foreground focus-visible:ring-ring mt-auto flex min-h-11 items-center justify-between gap-2 rounded-b-lg border-t px-4 py-1.5 text-sm transition-colors focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset"
    >
      <span>View models</span>
      <span className="flex items-center gap-2">
        {unpricedModelCount !== undefined ? (
          <span className="text-dark-yellow inline-flex items-center gap-1 text-xs">
            <TriangleAlert size="sm" color="inherit" aria-hidden />
            {unpricedModelCount} without price
          </span>
        ) : null}
        <ArrowUpRight size="sm" aria-hidden />
      </span>
    </Link>
  );
}
