import { useMemo } from "react";

import {
  AllowedGatewayItemsPreview,
  type AllowedGatewayPreviewItem,
} from "@/src/features/ai-gateway/components/AllowedGatewayItemsPreview/AllowedGatewayItemsPreview";
import type { GatewayEnabledModel } from "@/src/features/ai-gateway/types/gatewayEnabledModel";
import type { GatewayEnabledVirtualModel } from "@/src/features/ai-gateway/types/gatewayEnabledModels";

export type AllowedModelsPreviewProps = {
  /** All candidate models across connections. */
  models: readonly GatewayEnabledModel[];
  /** Configured virtual models (`route:<slug>`). */
  virtualModels?: readonly GatewayEnabledVirtualModel[];
  /** Slugs (`connection:model` or `route:<slug>`) allowed by the current patterns and pricing filter. */
  allowedSlugs: ReadonlySet<string>;
  /** Connections whose models couldn't be loaded, so none of theirs are listed. */
  unknownCatalogConnectionNames: string[];
  subjectLabel?: string;
  /** Starts expanded when true (defaults to collapsed). */
  defaultExpanded?: boolean;
};

/**
 * Collapsible, searchable list showing allowed models first and excluded models
 * struck through below, shared by access policy and API key model pickers.
 */
export function AllowedModelsPreview({
  models,
  virtualModels = [],
  allowedSlugs,
  unknownCatalogConnectionNames,
  subjectLabel = "The key",
  defaultExpanded = false,
}: AllowedModelsPreviewProps) {
  const items = useMemo<AllowedGatewayPreviewItem[]>(
    () => [
      ...virtualModels.map((virtualModel) => ({
        slug: virtualModel.fullSlug,
        primaryLabel: virtualModel.fullSlug,
        secondaryLabel: "virtual model",
        allowed: allowedSlugs.has(virtualModel.fullSlug),
      })),
      ...models.map((item) => ({
        slug: item.slug,
        primaryLabel: item.model,
        secondaryLabel: getConnectionName(item.slug),
        allowed: allowedSlugs.has(item.slug),
      })),
    ],
    [models, virtualModels, allowedSlugs],
  );

  const unknownSourcesNote =
    unknownCatalogConnectionNames.length > 0
      ? `Couldn't load the models of ${unknownCatalogConnectionNames.join(", ")}, so they aren't listed. ${subjectLabel} can still call the ones these patterns match.`
      : null;

  return (
    <AllowedGatewayItemsPreview
      items={items}
      singularLabel="model"
      pluralLabel="models"
      searchPlaceholder="Search models"
      noSearchMatchMessage="No models match your search."
      emptyMessage="No models available for your connections."
      unknownSourcesNote={unknownSourcesNote}
      defaultExpanded={defaultExpanded}
    />
  );
}

function getConnectionName(slug: string): string {
  const separatorIndex = slug.indexOf(":");
  return separatorIndex === -1 ? "" : slug.slice(0, separatorIndex);
}
