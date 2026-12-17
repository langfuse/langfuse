import { ObservationLevel } from "@langfuse/shared";
import { useMemo } from "react";

import { type DropdownMenuItemDefinition } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useViewPreferences } from "@/src/features/traces/contexts/ViewPreferencesProvider";
import { useTraceAnalyticsDimensions } from "@/src/features/traces/hooks/useTraceAnalyticsDimensions";

export function useTraceViewOptionsMenuItems(): DropdownMenuItemDefinition[] {
  const capture = usePostHogClientCapture();
  const analyticsDimensions = useTraceAnalyticsDimensions();

  const {
    showComments,
    setShowComments,
    showScores,
    setShowScores,
    showDuration,
    setShowDuration,
    showCostTokens,
    setShowCostTokens,
    minObservationLevel,
    setMinObservationLevel,
    collapseSystemPrompt,
    setCollapseSystemPrompt,
  } = useViewPreferences();

  return useMemo(
    (): DropdownMenuItemDefinition[] => [
      {
        type: "checkbox",
        id: "show-comments",
        title: "Show comments",
        checked: showComments,
        closeOnCheckedChange: false,
        onCheckedChange: setShowComments,
      },
      {
        type: "checkbox",
        id: "show-scores",
        title: "Show scores",
        checked: showScores,
        closeOnCheckedChange: false,
        onCheckedChange: (checked) => {
          capture("trace_detail:observation_tree_toggle_scores", {
            show: checked,
            ...analyticsDimensions,
          });
          setShowScores(checked);
        },
      },
      {
        type: "checkbox",
        id: "show-duration",
        title: "Show duration",
        checked: showDuration,
        closeOnCheckedChange: false,
        onCheckedChange: setShowDuration,
      },
      {
        type: "checkbox",
        id: "show-cost",
        title: "Show cost",
        checked: showCostTokens,
        closeOnCheckedChange: false,
        onCheckedChange: setShowCostTokens,
      },
      {
        type: "checkbox",
        id: "collapse-system-prompts",
        title: "Collapse system prompts",
        checked: collapseSystemPrompt,
        closeOnCheckedChange: false,
        onCheckedChange: (checked) => {
          capture("trace_detail:system_prompt_collapse_toggle", {
            collapsed: checked,
            source: "settings",
          });
          setCollapseSystemPrompt(checked);
        },
      },
      {
        type: "submenu",
        id: "min-observation-level",
        title: `Min level: ${minObservationLevel}`,
        items: Object.values(ObservationLevel).map((level) => ({
          type: "radio" as const,
          id: `min-level-${level}`,
          title: level,
          checked: minObservationLevel === level,
          onSelect: () => setMinObservationLevel(level),
        })),
      },
    ],
    [
      analyticsDimensions,
      capture,
      collapseSystemPrompt,
      minObservationLevel,
      setCollapseSystemPrompt,
      setMinObservationLevel,
      setShowComments,
      setShowCostTokens,
      setShowDuration,
      setShowScores,
      showComments,
      showCostTokens,
      showDuration,
      showScores,
    ],
  );
}
