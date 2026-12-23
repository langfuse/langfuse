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
  inactiveReason,
}: TopicsFacetTabsProps) {
  const selected = facets.find((facet) => facet.facetId === selectedFacet);
  return (
    <div className="ph-no-capture flex items-center gap-1 text-sm">
      <Tabs
        value={inactiveReason ? "" : selectedFacet}
        onValueChange={onSelectFacet}
      >
        <Tabs.List variant="inset" size="sm" aria-label="Topics facets">
          {facets.map((facet) =>
            activeMenu && !inactiveReason && facet.facetId === selectedFacet ? (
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
                disabled={
                  inactiveReason ? { disabledReason: inactiveReason } : false
                }
              >
                <span className="inline-flex items-center gap-1">
                  {facet.name}
                  {/* Holds the menu chevron's space, so the toolbar doesn't shift. */}
                  {activeMenu && facet.facetId === selectedFacet && (
                    <span className="invisible inline-flex">
                      <ChevronDown size="sm" aria-hidden />
                    </span>
                  )}
                </span>
              </Tabs.Trigger>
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
  /** Shows the tabs with none selected and none selectable, e.g. while a view shows every facet. */
  inactiveReason?: string;
};
