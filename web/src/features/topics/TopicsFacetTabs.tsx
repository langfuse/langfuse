import { Pencil, Plus } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";

export function TopicsFacetTabs({
  facets,
  selectedFacet,
  onSelectFacet,
  onCustomize,
  onAddFacet,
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
        <IconButton
          icon={Pencil}
          label="Customize facets"
          variant="ghost"
          size="md"
          disabled={Boolean(inactiveReason)}
          onClick={onCustomize}
        />
      )}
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
  /** Opens the selected facet's page, where it is viewed, edited or duplicated. */
  onCustomize?: () => void;
  /** Opens the empty new facet page. */
  onAddFacet?: () => void;
  /** Shows the tabs with none selected and none selectable, and Customize disabled, e.g. while a view shows every facet. */
  inactiveReason?: string;
};
