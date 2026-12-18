import { CircleAlert } from "@langfuse/icons";
import { keepPreviousData } from "@tanstack/react-query";
import { Spinner } from "@/src/components/layouts/Spinner";
import { api } from "@/src/utils/api";
import { TopicsCenteredState } from "../TopicsCenteredState";
import { type TopicMapScope } from "../useFacetTopicTraces";
import { TopicSankey } from "./TopicSankey";

/** As many columns as the chart draws. */
const MAX_FACETS = 5;

/** The map's facets side by side, in their tab order. */
export function TopicSankeyView({
  projectId,
  scope,
  facetIds,
  grouped,
  showUnassigned,
}: {
  projectId: string;
  scope: TopicMapScope;
  facetIds: string[];
  /** Draw a facet's groups in place of their topics. */
  grouped: boolean;
  showUnassigned: boolean;
}) {
  const flows = api.topics.facetFlows.useQuery(
    {
      projectId,
      ruleId: scope.ruleId,
      analysisId: scope.analysisId,
      facetIds: facetIds.slice(0, MAX_FACETS),
      grouped,
    },
    { placeholderData: keepPreviousData },
  );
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
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-6">
      <TopicSankey flows={flows.data} showUnassigned={showUnassigned} />
    </div>
  );
}
