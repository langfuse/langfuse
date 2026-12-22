import { useId, useMemo, useState, type KeyboardEvent } from "react";

import { ExpandToggle } from "@/src/components/design-system/ExpandToggle/ExpandToggle";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { cn } from "@/src/utils/tailwind";

export type AllowedGatewayPreviewItem = {
  slug: string;
  primaryLabel: string;
  secondaryLabel: string;
  allowed: boolean;
};

export type AllowedGatewayItemsPreviewProps = {
  items: readonly AllowedGatewayPreviewItem[];
  singularLabel: string;
  pluralLabel: string;
  searchPlaceholder: string;
  noSearchMatchMessage: string;
  emptyMessage: string;
  unknownSourcesNote?: string | null;
  defaultExpanded?: boolean;
};

/**
 * Collapsible, searchable preview list showing allowed items first and excluded
 * items struck through below. Shared by model and MCP tool access policy dialogs.
 */
export function AllowedGatewayItemsPreview({
  items,
  singularLabel,
  pluralLabel,
  searchPlaceholder,
  noSearchMatchMessage,
  emptyMessage,
  unknownSourcesNote = null,
  defaultExpanded = false,
}: AllowedGatewayItemsPreviewProps) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [search, setSearch] = useState("");

  const { orderedItems, allowedCount } = useMemo(() => {
    const allowed: AllowedGatewayPreviewItem[] = [];
    const denied: AllowedGatewayPreviewItem[] = [];
    for (const item of items) {
      if (item.allowed) {
        allowed.push(item);
      } else {
        denied.push(item);
      }
    }
    return {
      orderedItems: [...allowed, ...denied],
      allowedCount: allowed.length,
    };
  }, [items]);

  const normalizedSearch = search.trim().toLowerCase();
  const visibleItems = useMemo(() => {
    if (!normalizedSearch) return orderedItems;
    return orderedItems.filter(
      (item) =>
        item.primaryLabel.toLowerCase().includes(normalizedSearch) ||
        item.secondaryLabel.toLowerCase().includes(normalizedSearch) ||
        item.slug.toLowerCase().includes(normalizedSearch),
    );
  }, [normalizedSearch, orderedItems]);

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter") event.preventDefault();
  };

  const handleSearchSubmit = () => {};

  const totalCount = items.length;
  const unitLabel = totalCount === 1 ? singularLabel : pluralLabel;
  const summaryLabel = `${allowedCount} of ${totalCount} ${unitLabel} allowed`;

  return (
    <div className="flex flex-col gap-2">
      {unknownSourcesNote ? (
        <p className="text-muted-foreground text-sm">{unknownSourcesNote}</p>
      ) : null}

      {totalCount === 0 && !unknownSourcesNote ? (
        <p className="text-muted-foreground text-sm">{emptyMessage}</p>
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
            // Align search and list with the summary text after ExpandToggle's 14px chevron + 6px gap.
            <div id={panelId} className="flex flex-col gap-2 pl-5">
              <div onKeyDown={handleSearchKeyDown}>
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  onSubmit={handleSearchSubmit}
                  placeholder={searchPlaceholder}
                />
              </div>

              <div className="border-border bg-background overflow-hidden rounded-md border">
                {visibleItems.length === 0 ? (
                  <p className="text-muted-foreground px-3 py-4 text-center text-xs">
                    {noSearchMatchMessage}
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
                          {item.primaryLabel}
                        </span>
                        {item.secondaryLabel ? (
                          <span className="text-muted-foreground shrink-0 text-xs">
                            {item.secondaryLabel}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
