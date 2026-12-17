/**
 * View-option menu items (toggles + min-level submenu) without the
 * dropdown shell, so they can be reused inside the navigation header's overflow
 * "⋯" menu when the panel is too narrow for inline toolbar icons.
 */

import { ObservationLevel } from "@langfuse/shared";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuLabel,
} from "@/src/components/ui/dropdown-menu";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useViewPreferences } from "@/src/features/traces/contexts/ViewPreferencesProvider";
import { useTraceAnalyticsDimensions } from "@/src/features/traces/hooks/useTraceAnalyticsDimensions";

export function TraceViewOptionsMenuItems() {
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

  return (
    <>
      <div className="space-y-0 p-0 py-1">
        <DropdownMenuItem
          asChild
          onSelect={(e) => e.preventDefault()}
          className="px-2 py-1"
        >
          <div className="flex w-full items-center justify-between">
            <span className="mr-2">Show Comments</span>
            <Switch
              size="sm"
              checked={showComments}
              onCheckedChange={setShowComments}
            />
          </div>
        </DropdownMenuItem>

        <DropdownMenuItem
          asChild
          onSelect={(e) => e.preventDefault()}
          className="px-2 py-1"
        >
          <div className="flex w-full items-center justify-between">
            <span className="mr-2">Show Scores</span>
            <Switch
              size="sm"
              checked={showScores}
              onCheckedChange={(checked) => {
                capture("trace_detail:observation_tree_toggle_scores", {
                  show: checked,
                  ...analyticsDimensions,
                });
                setShowScores(checked);
              }}
            />
          </div>
        </DropdownMenuItem>

        <DropdownMenuItem
          asChild
          onSelect={(e) => e.preventDefault()}
          className="px-2 py-1"
        >
          <div className="flex w-full items-center justify-between">
            <span className="mr-2">Show Duration</span>
            <Switch
              size="sm"
              checked={showDuration}
              onCheckedChange={setShowDuration}
            />
          </div>
        </DropdownMenuItem>

        <DropdownMenuItem
          asChild
          onSelect={(e) => e.preventDefault()}
          className="px-2 py-1"
        >
          <div className="flex w-full items-center justify-between">
            <span className="mr-2">Show Cost</span>
            <Switch
              size="sm"
              checked={showCostTokens}
              onCheckedChange={setShowCostTokens}
            />
          </div>
        </DropdownMenuItem>

        <DropdownMenuItem
          asChild
          onSelect={(e) => e.preventDefault()}
          className="px-2 py-1"
        >
          <div className="flex w-full items-center justify-between">
            <span className="mr-2">Collapse System Prompts</span>
            <Switch
              size="sm"
              checked={collapseSystemPrompt}
              onCheckedChange={(checked) => {
                capture("trace_detail:system_prompt_collapse_toggle", {
                  collapsed: checked,
                  source: "settings",
                });
                setCollapseSystemPrompt(checked);
              }}
            />
          </div>
        </DropdownMenuItem>
      </div>

      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <span className="flex items-center">
            Min Level: {minObservationLevel}
          </span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuLabel className="font-bold">
            Minimum Level
          </DropdownMenuLabel>
          {Object.values(ObservationLevel).map((level) => (
            <DropdownMenuItem
              key={level}
              onSelect={(e) => {
                e.preventDefault();
                setMinObservationLevel(level);
              }}
            >
              {level}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}
