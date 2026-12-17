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
                  title={`${facet.name} (${activeMenu.kind})`}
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
      {onNewFacet && selected && (
        <IconButton
          icon={Plus}
          label="New facet"
          variant="ghost"
          size="sm"
          onClick={onNewFacet}
        />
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
  onNewFacet?: () => void;
};
