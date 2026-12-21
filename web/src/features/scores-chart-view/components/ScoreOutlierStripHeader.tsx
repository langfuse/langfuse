import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import DocPopup, { DocPopupTrigger } from "@/src/components/layouts/doc-popup";
import { SCORE_OUTLIER_STRIP_METRICS } from "@/src/features/scores-chart-view/constants/scoreOutlierStripMetrics";
import {
  type ScoreOutlierAggKey,
  type ScoreOutlierMetricKey,
} from "@/src/features/scores-chart-view/types";

const MODE_OPTIONS: ScoreOutlierMetricKey[] = ["count", "value"];

const modeLabel = (mode: ScoreOutlierMetricKey): string =>
  SCORE_OUTLIER_STRIP_METRICS[mode].shortLabel;

/**
 * The small controls row above the outlier strip's bars: the mode
 * ("Count"/"Value") dropdown, the value-mode info popup, and the
 * aggregation (avg/min/max) dropdown when there's a choice. Pulled out of
 * `ScoresOutlierStrip` (the data-fetching container) so it's a plain,
 * storyable component — verifying something purely visual like the info
 * icon's alignment shouldn't require mocking `dashboard.executeQuery`.
 */
export function ScoreOutlierStripHeader({
  mode,
  onModeChange,
  aggregation,
  aggOptions,
  onAggregationChange,
}: {
  mode: ScoreOutlierMetricKey;
  onModeChange: (mode: ScoreOutlierMetricKey) => void;
  aggregation: ScoreOutlierAggKey;
  aggOptions: readonly ScoreOutlierAggKey[];
  onAggregationChange: (aggregation: ScoreOutlierAggKey) => void;
}) {
  const def = SCORE_OUTLIER_STRIP_METRICS[mode];

  // "Count" covers every score type; "Value" only reflects numeric/Boolean
  // rows, so flag that explicitly rather than leaving it a silent gap.
  const valueModeInfo =
    mode === "value" ? (
      <DocPopup description="Categorical and text scores have no numeric value, so they're excluded from Value.">
        {({ getTriggerProps }) => (
          <DocPopupTrigger triggerProps={getTriggerProps()} />
        )}
      </DocPopup>
    ) : null;

  const modeMenu = (
    <DropdownMenu
      placement="bottom-start"
      ariaLabel="Chart mode"
      items={MODE_OPTIONS.map((nextMode) => ({
        type: "item",
        id: nextMode,
        title: modeLabel(nextMode),
        onClick: () => {
          if (nextMode !== mode) onModeChange(nextMode);
        },
      }))}
    >
      {({ getTriggerProps }) => (
        <button
          {...getTriggerProps()}
          type="button"
          aria-label={`Chart mode: ${modeLabel(mode)}`}
          className="text-foreground hover:text-muted-foreground flex items-center gap-0.5 text-xs leading-none font-bold"
        >
          {modeLabel(mode)}
          <DropdownIndicator size="sm" nudge />
        </button>
      )}
    </DropdownMenu>
  );

  const aggregationMenu =
    aggOptions.length > 1 ? (
      <span className="flex items-baseline gap-1">
        <DropdownMenu
          placement="bottom-start"
          ariaLabel={`${def.shortLabel} aggregation`}
          items={aggOptions.map((agg) => ({
            type: "item",
            id: agg,
            title: agg,
            onClick: () => {
              if (agg !== aggregation) onAggregationChange(agg);
            },
          }))}
        >
          {({ getTriggerProps }) => (
            <button
              {...getTriggerProps()}
              type="button"
              aria-label={`${def.shortLabel} aggregation: ${aggregation}`}
              className="text-muted-foreground hover:text-foreground flex items-center gap-0.5 text-xs leading-none underline-offset-2 hover:underline"
            >
              {aggregation}
              <DropdownIndicator size="sm" nudge />
            </button>
          )}
        </DropdownMenu>
      </span>
    ) : null;

  return (
    // `items-center`, not `items-baseline`: the info icon has no text
    // baseline to align against, and both text triggers share the same
    // `text-xs leading-none` line height, so centering by box (not text
    // metrics) lines everything up without any one-off icon offset.
    <div className="flex items-center gap-1.5">
      {/* Tighter gap than the row's own `gap-1.5`: the icon annotates
          "Value" specifically, so it reads as attached to it rather than
          floating evenly between it and the aggregation dropdown. */}
      <span className="flex items-center gap-1">
        {modeMenu}
        {valueModeInfo}
      </span>
      {/* The bar's aggregate must be legible where there is a choice
          (avg/min/max); single-option metrics are unambiguous and render no
          aggregation label. */}
      {aggregationMenu}
    </div>
  );
}
