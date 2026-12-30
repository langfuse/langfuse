import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import useLocalStorage from "@/src/components/useLocalStorage";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { useTopicsCapture } from "./useTopicsCapture";

const TOPICS_RESULTS_VIEWS = [
  { value: "scatter", label: "Scatter" },
  { value: "treemap", label: "Treemap" },
  { value: "sankey", label: "Sankey", internal: true },
] as const;

export type TopicsResultsView = (typeof TOPICS_RESULTS_VIEWS)[number]["value"];

/** Internal views only show with Internal View on. */
function useResultsViews() {
  const internal = useInternalFeaturesEnabled();
  return TOPICS_RESULTS_VIEWS.filter(
    (option) => internal || !("internal" in option),
  );
}

export function TopicsResultsViewSelect({
  value,
  onValueChange,
}: TopicsResultsViewSelectProps) {
  const views = useResultsViews();
  return (
    <Tabs
      value={value}
      onValueChange={(next) => onValueChange(next as TopicsResultsView)}
    >
      <Tabs.List variant="inset" size="sm" aria-label="Topics view">
        {views.map((option) =>
          "internal" in option ? (
            <Tabs.Trigger key={option.value} value={option.value}>
              <span className="inline-flex items-center gap-1.5">
                {option.label}
                <FeatureReleaseStatus status="internal" />
              </span>
            </Tabs.Trigger>
          ) : (
            <Tabs.Trigger
              key={option.value}
              value={option.value}
              label={option.label}
            />
          ),
        )}
      </Tabs.List>
    </Tabs>
  );
}

export function useTopicsResultsView() {
  const { view, selectView } = usePersistedResultsView(
    "topicsResultsView",
    useResultsViews().map((option) => option.value),
  );
  return [view, selectView] as const;
}

/** Mobile keeps its own stored choice; "map" is the scatter there. */
export type MobileTopicsVisualization = "treemap" | "map";

/** The handheld Visualize tab. */
export function useMobileTopicsVisualization() {
  const { view, selectView } =
    usePersistedResultsView<MobileTopicsVisualization>(
      "topicsMobileVisualization",
      ["map", "treemap"],
      "mobile",
    );
  return { view, onViewChange: selectView };
}

/** Defaults to, and falls back to, the first view when the stored one is no longer available. */
function usePersistedResultsView<
  T extends TopicsResultsView | MobileTopicsVisualization,
>(storageKey: string, views: readonly T[], surface?: "mobile") {
  const capture = useTopicsCapture();
  const [stored, setStored] = useLocalStorage<T>(storageKey, views[0]);
  const view = views.includes(stored) ? stored : views[0];
  function selectView(nextView: T) {
    if (nextView === view) return;
    capture("topics:results_view_select", {
      view: nextView,
      previousView: view,
      ...(surface && { surface }),
    });
    setStored(nextView);
  }
  return { view, selectView };
}

type TopicsResultsViewSelectProps = {
  value: TopicsResultsView;
  onValueChange: (view: TopicsResultsView) => void;
};
