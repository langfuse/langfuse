"use client";

import { InAppAgentWindowHost } from "@/src/features/in-app-agent/components/InAppAgentWindowHost";
import { useIsInAppAgentLauncherVisible } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";

/**
 * Mounts the floating assistant window when launcher entry points are visible.
 * Kept separate from {@link InAppAgentWindowHost} so layout chrome does not
 * subscribe to streaming agent context updates.
 */
export function ConnectedInAppAgentWindowHost() {
  const isInAppAgentLauncherVisible = useIsInAppAgentLauncherVisible();

  return (
    <div className="contents">
      {isInAppAgentLauncherVisible ? <InAppAgentWindowHost /> : null}
    </div>
  );
}
