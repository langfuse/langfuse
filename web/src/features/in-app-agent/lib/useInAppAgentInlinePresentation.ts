import {
  useInAppAiAgent,
  useIsInAppAgentLauncherVisible,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import type { InAppAgentLayoutMode } from "@/src/features/in-app-agent/lib/useInAppAgentLayoutMode";
import { useIsHandheld } from "@/src/hooks/use-mobile";

/**
 * The layout the window currently takes inline with the page content, or null
 * while it is closed or shown as the handheld drawer. A phone has one
 * presentation, so the layout mode only applies on desktop.
 */
export function useInAppAgentInlinePresentation(): InAppAgentLayoutMode | null {
  const isInAppAgentLauncherVisible = useIsInAppAgentLauncherVisible();
  const { open, layoutMode } = useInAppAiAgent();
  const isHandheld = useIsHandheld();

  if (!isInAppAgentLauncherVisible || !open || isHandheld) {
    return null;
  }

  return layoutMode;
}
