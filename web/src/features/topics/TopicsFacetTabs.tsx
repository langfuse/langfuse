import { ChevronDown, Plus } from "@langfuse/icons";
import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";

export function TopicsFacetTabs({
  facets,
  selectedFacet,
  onSelectFacet,
  activeMenu,
  hiddenFacets = [],
  onShowFacet,
  onNewFacet,
}: TopicsFacetTabsProps) {
  const selected = facets.find((facet) => facet.facetId === selectedFacet);
  return (
    <div className="ph-no-capture flex items-center gap-1 text-sm">
      <Tabs value={selectedFacet} onValueChange={onSelectFacet}>
        <Tabs.List variant="inset" size="sm" aria-label="Topics facets">
          {facets.map((facet) =>
            activeMenu && facet.facetId === selectedFacet ? (
              <Tabs.Trigger key={facet.facetId} value={facet.facetId}>
                <DropdownMenu
                  title={`${facet.name} · ${activeMenu.kind}`}
                  items={activeMenu.items}
                >
                  {({ getTriggerProps }) => (
                    <span
                      {...getTriggerProps()}
                      className="inline-flex items-center gap-1"
                    >
                      {facet.name}
                      <ChevronDown size="sm" aria-label="Facet actions" />
                    </span>
                  )}
                </DropdownMenu>
              </Tabs.Trigger>
            ) : (
              <Tabs.Trigger
                key={facet.facetId}
                value={facet.facetId}
                label={facet.name}
              />
            ),
          )}
        </Tabs.List>
      </Tabs>
      {hiddenFacets.length > 0 && onShowFacet ? (
        <DropdownMenu
          title="Hidden facets · click to show"
          items={hiddenFacets.map((facet) => ({
            type: "item" as const,
            id: facet.facetId,
            title: facet.name,
            description: facet.kind,
            onClick: () => onShowFacet(facet.facetId),
          }))}
          footerItems={
            onNewFacet
              ? [
                  {
                    type: "item",
                    id: "new-facet",
                    title: "New facet",
                    icon: Plus,
                    onClick: onNewFacet,
                  },
                ]
              : undefined
          }
        >
          {({ getTriggerProps }) => (
            <span {...getTriggerProps()} className="inline-flex">
              <IconButton
                icon={ChevronDown}
                label="Hidden facets"
                variant="ghost"
                size="sm"
              />
            </span>
          )}
        </DropdownMenu>
      ) : (
        onNewFacet &&
        selected && (
          <IconButton
            icon={Plus}
            label="New facet"
            variant="ghost"
            size="sm"
            onClick={onNewFacet}
          />
        )
      )}
    </div>
  );
}

type TopicsFacetTabsProps = {
  facets: readonly { facetId: string; name: string }[];
  selectedFacet: string;
  onSelectFacet: (facetId: string) => void;
  /** Actions for the selected facet, opened from its tab. */
  activeMenu?: { kind: string; items: DropdownMenuItemDefinition[] };
  /** Facets of the map the user hid from the tab row. */
  hiddenFacets?: readonly { facetId: string; name: string; kind: string }[];
  onShowFacet?: (facetId: string) => void;
  onNewFacet?: () => void;
};
