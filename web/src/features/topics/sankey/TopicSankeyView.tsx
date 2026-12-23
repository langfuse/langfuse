import { useState } from "react";
import { CircleAlert, Radio } from "@langfuse/icons";
import { keepPreviousData } from "@tanstack/react-query";
import { Spinner } from "@/src/components/layouts/Spinner";
import { api } from "@/src/utils/api";
import { TopicsCenteredState } from "../TopicsCenteredState";
import { type TopicMapScope } from "../useFacetTopicTraces";
import { TopicSankey } from "./TopicSankey";
import { type SankeyColumn, TopicSankeyControls } from "./TopicSankeyControls";

/** As many columns as the chart draws. */
const MAX_FACETS = 5;
/** Topics or groups per facet; the rest fold into Other. */
const TOP_NODES = 5;

/** The map's facets side by side, in the order and selection the user picks. */
export function TopicSankeyView({
  projectId,
  scope,
  facets,
  showUnassigned,
}: {
  projectId: string;
  scope: TopicMapScope;
  /** Facets with topics, in tab order; the first MAX_FACETS start as columns. */
  facets: {
    facetId: string;
    name: string;
    hasGroups: boolean;
    /** Groups the user's view hides; their topics fold into Other. */
    hiddenGroupIds: string[];
  }[];
  showUnassigned: boolean;
}) {
  const [picked, setPicked] = useState<SankeyColumn[]>([]);
  const [grouped, setGrouped] = useState(true);
  // The user's order and selection first; facets new to this map follow.
  const columns: SankeyColumn[] = [
    ...picked.flatMap((column) => {
      const facet = facets.find((each) => each.facetId === column.facetId);
      return facet ? [{ ...column, name: facet.name }] : [];
    }),
    ...facets
      .filter((facet) => !picked.some((c) => c.facetId === facet.facetId))
      .map((facet, index) => ({
        facetId: facet.facetId,
        name: facet.name,
        shown: picked.length === 0 && index < MAX_FACETS,
      })),
  ];
  const facetIds = columns
    .filter((column) => column.shown)
    .map((column) => column.facetId)
    .slice(0, MAX_FACETS);
  const flows = api.topics.facetFlows.useQuery(
    {
      projectId,
      ruleId: scope.ruleId,
      analysisId: scope.analysisId,
      facetIds,
      grouped,
      maxNodes: TOP_NODES,
      hiddenGroupIds: Object.fromEntries(
        facets
          .filter((facet) => facetIds.includes(facet.facetId))
          .map((facet) => [facet.facetId, facet.hiddenGroupIds]),
      ),
    },
    { placeholderData: keepPreviousData, enabled: facetIds.length > 0 },
  );
  if (facets.length === 0) {
    return (
      <TopicsCenteredState
        icon={<Radio size="lg" color="muted" aria-hidden />}
        title="No topics yet"
        body="The Sankey shows once this map’s facets have topics."
      />
    );
  }
  const hasGroups = facets.some((facet) => facet.hasGroups);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-4 pt-3">
        <TopicSankeyControls
          columns={columns}
          maxShown={MAX_FACETS}
          onColumnsChange={setPicked}
          grouped={hasGroups ? grouped : undefined}
          onGroupedChange={setGrouped}
        />
      </div>
      {renderChart()}
    </div>
  );
  function renderChart() {
    if (flows.error) {
      return (
        <TopicsCenteredState
          icon={<CircleAlert size="lg" color="destructive" aria-hidden />}
          title="Couldn’t load topics"
          body={flows.error.message}
        />
      );
    }
    if (!flows.data) {
      return <Spinner message="Loading topics" />;
    }
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-6">
        <TopicSankey flows={flows.data} showUnassigned={showUnassigned} />
        <p className="text-muted-foreground pt-2 text-xs">
          Showing the top {TOP_NODES}{" "}
          {hasGroups && grouped ? "groups" : "topics"} per facet. All others are
          in Other.
        </p>
      </div>
    );
  }
}
