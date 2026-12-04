import { useId, useMemo, useState } from "react";
import { Search, X } from "@langfuse/icons";

import { ExpandToggle } from "@/src/components/design-system/ExpandToggle/ExpandToggle";
import type { GatewayEnabledModel } from "@/src/features/ai-gateway/types/gatewayEnabledModel";
import { cn } from "@/src/utils/tailwind";

export type AllowedModelsPreviewProps = {
  /** All candidate models across connections. */
  models: readonly GatewayEnabledModel[];
  /** Slugs (`connection:model`) allowed by the current patterns and pricing filter. */
  allowedSlugs: ReadonlySet<string>;
  /** Connections whose models couldn't be loaded, so none of theirs are listed. */
  unknownCatalogConnectionNames: string[];
  subjectLabel?: string;
  /** Starts expanded when true (defaults to collapsed). */
  defaultExpanded?: boolean;
};

type PreviewModelItem = {
  slug: string;
  model: string;
  connectionName: string;
  allowed: boolean;
};

function getConnectionName(slug: string): string {
  const separatorIndex = slug.indexOf(":");
  return separatorIndex === -1 ? "" : slug.slice(0, separatorIndex);
}

/**
 * Collapsible, searchable list showing allowed models first and excluded models
 * struck through below, shared by access policy and API key model pickers.
 */
export function AllowedModelsPreview({
  models,
  allowedSlugs,
  unknownCatalogConnectionNames,
  subjectLabel = "The key",
  defaultExpanded = false,
}: AllowedModelsPreviewProps) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [search, setSearch] = useState("");

  const { orderedItems, allowedCount } = useMemo(() => {
    const allowed: PreviewModelItem[] = [];
    const denied: PreviewModelItem[] = [];
    for (const item of models) {
      const entry: PreviewModelItem = {
        slug: item.slug,
        model: item.model,
        connectionName: getConnectionName(item.slug),
        allowed: allowedSlugs.has(item.slug),
      };
      if (entry.allowed) {
        allowed.push(entry);
      } else {
        denied.push(entry);
      }
    }
    return {
      orderedItems: [...allowed, ...denied],
      allowedCount: allowed.length,
    };
  }, [models, allowedSlugs]);

  const normalizedSearch = search.trim().toLowerCase();
  const visibleItems = useMemo(() => {
    if (!normalizedSearch) return orderedItems;
    return orderedItems.filter(
      (item) =>
        item.model.toLowerCase().includes(normalizedSearch) ||
        item.connectionName.toLowerCase().includes(normalizedSearch) ||
        item.slug.toLowerCase().includes(normalizedSearch),
    );
  }, [normalizedSearch, orderedItems]);

  const totalCount = models.length;
  const summaryLabel = `${allowedCount} of ${totalCount} ${totalCount === 1 ? "model" : "models"} allowed`;

  return (
    <div className="flex flex-col gap-2">
      {unknownCatalogConnectionNames.length > 0 ? (
        <p className="text-muted-foreground text-sm">
          {`Couldn't load the models of ${unknownCatalogConnectionNames.join(", ")}, so they aren't listed. ${subjectLabel} can still call the ones these patterns match.`}
        </p>
      ) : null}

      {totalCount === 0 && unknownCatalogConnectionNames.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No models available for your connections.
        </p>
      ) : null}

      {totalCount > 0 ? (
        <div className="flex flex-col gap-2">
          <div>
            <ExpandToggle
              variant="icon"
              iconPosition="left"
              size="sm"
              expanded={expanded}
              onExpandedChange={setExpanded}
              controls={panelId}
              label={summaryLabel}
              expandedLabel={summaryLabel}
            />
          </div>

          {expanded ? (
            <div
              id={panelId}
              className="border-border bg-background overflow-hidden rounded-md border"
            >
              <div className="border-border flex items-center gap-2 border-b px-3 py-1.5">
                <Search size="sm" color="muted" aria-hidden />
                <input
                  type="search"
                  data-1p-ignore
                  value={search}
                  placeholder="Search models"
                  aria-label="Search models"
                  onChange={(event) => setSearch(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.preventDefault();
                  }}
                  className="placeholder:text-muted-foreground min-w-0 flex-1 appearance-none border-0 bg-transparent py-0.5 text-sm shadow-none outline-hidden focus:ring-0 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                />
                {search !== "" ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearch("")}
                    className="text-muted-foreground hover:text-foreground inline-flex shrink-0 items-center justify-center rounded-sm p-0.5"
                  >
                    <X size="sm" aria-hidden />
                  </button>
                ) : null}
              </div>

              {visibleItems.length === 0 ? (
                <p className="text-muted-foreground px-3 py-4 text-center text-xs">
                  No models match your search.
                </p>
              ) : (
                <ul className="ph-no-capture max-h-56 overflow-y-auto py-1">
                  {visibleItems.map((item) => (
                    <li
                      key={item.slug}
                      className="flex items-center justify-between gap-3 px-3 py-1.5"
                    >
                      <span
                        title={item.slug}
                        className={cn(
                          "min-w-0 truncate font-mono text-xs",
                          item.allowed
                            ? "text-foreground"
                            : "text-muted-foreground line-through",
                        )}
                      >
                        {item.model}
                      </span>
                      {item.connectionName ? (
                        <span className="text-muted-foreground shrink-0 text-xs">
                          {item.connectionName}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
