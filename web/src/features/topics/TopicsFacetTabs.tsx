import { Plus } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";

export function TopicsFacetTabs({
  facets,
  selectedFacet,
  onSelectFacet,
  onAddFacet,
  inactiveReason,
}: TopicsFacetTabsProps) {
  return (
    <div className="ph-no-capture flex items-center gap-1 text-sm">
      <Tabs
        value={inactiveReason ? "" : selectedFacet}
        onValueChange={onSelectFacet}
      >
        <Tabs.List variant="inset" size="sm" aria-label="Topics facets">
          {facets.map((facet) => (
            <Tabs.Trigger
              key={facet.facetId}
              value={facet.facetId}
              label={facet.name}
              disabled={
                inactiveReason ? { disabledReason: inactiveReason } : false
              }
            />
          ))}
        </Tabs.List>
      </Tabs>
      {onAddFacet && (
        <Button
          text="Add facet"
          icon={Plus}
          variant="ghost"
          size="sm"
          onClick={onAddFacet}
        />
      )}
    </div>
  );
}

type TopicsFacetTabsProps = {
  facets: readonly { facetId: string; name: string }[];
  selectedFacet: string;
  onSelectFacet: (facetId: string) => void;
  /** Opens the empty new facet page. */
  onAddFacet?: () => void;
  /** Shows the tabs with none selected and none selectable, e.g. while a view shows every facet. */
  inactiveReason?: string;
};
