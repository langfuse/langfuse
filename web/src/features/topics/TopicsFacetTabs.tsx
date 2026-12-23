import { Pencil } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";

export function TopicsFacetTabs({
  facets,
  selectedFacet,
  onSelectFacet,
  onCustomize,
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
      {onCustomize && selected && (
        // Matches the 24px tabs; the shared Button has no size that small.
        <span className="flex [&>button]:h-6">
          <Button
            text="Customize facets"
            icon={Pencil}
            variant="ghost"
            size="sm"
            onClick={onCustomize}
          />
        </span>
      )}
    </div>
  );
}

type TopicsFacetTabsProps = {
  facets: readonly { facetId: string; name: string }[];
  selectedFacet: string;
  onSelectFacet: (facetId: string) => void;
  /** Opens the selected facet's page, where it is viewed, edited or duplicated. */
  onCustomize?: () => void;
  /** Shows the tabs with none selected and none selectable, e.g. while a view shows every facet. */
  inactiveReason?: string;
};
