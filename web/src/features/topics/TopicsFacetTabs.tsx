import { TriangleAlert } from "@langfuse/icons";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";

export function TopicsFacetTabs({
  facets,
  selectedFacet,
  onSelectFacet,
  failedFacetIds,
}: TopicsFacetTabsProps) {
  return (
    <div className="ph-no-capture flex text-sm">
      <Tabs value={selectedFacet} onValueChange={onSelectFacet}>
        <Tabs.List variant="inset" size="sm" aria-label="Topics facets">
          {facets.map((facet) =>
            failedFacetIds?.has(facet.facetId) ? (
              <Tabs.Trigger
                key={facet.facetId}
                value={facet.facetId}
                title={`${facet.name} — Last update failed`}
              >
                <span
                  className="min-w-0 truncate leading-normal"
                  title={facet.name}
                >
                  {facet.name}
                </span>
                <TriangleAlert
                  size="sm"
                  __rawClassName="text-dark-yellow shrink-0"
                  aria-label="Last update failed"
                />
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
    </div>
  );
}

type TopicsFacetTabsProps = {
  facets: readonly { facetId: string; name: string }[];
  selectedFacet: string;
  onSelectFacet: (facetId: string) => void;
  failedFacetIds?: ReadonlySet<string>;
};
