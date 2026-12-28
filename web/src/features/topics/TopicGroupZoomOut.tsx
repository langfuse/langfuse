import { useEffect } from "react";
import { ArrowLeft } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { groupNoun } from "./TopicGroupRail";
import { type TopicGroupDisplay } from "./topic-groups";

/** Escape goes back to all groups while one is open, unless something on top takes it first. */
export function useEscapeToShowAll(
  onShowAll: () => void,
  {
    beforeTooltips = false,
  }: {
    /** An open tooltip takes Escape for itself; true hears the key ahead of it. */
    beforeTooltips?: boolean;
  } = {},
) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Escape first closes whatever sits on top, like a peek or a menu.
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      onShowAll();
    }
    window.addEventListener("keydown", onKeyDown, beforeTooltips);
    return () =>
      window.removeEventListener("keydown", onKeyDown, beforeTooltips);
  }, [onShowAll, beforeTooltips]);
}

/** Floats top left over an open group's scatter map; it and Escape go back to all groups. */
export function TopicGroupZoomOut({
  groups,
  onShowAll,
}: {
  groups: readonly TopicGroupDisplay[];
  onShowAll: () => void;
}) {
  useEscapeToShowAll(onShowAll);
  return (
    <div className="bg-background/85 absolute top-2 left-2 z-20 rounded-md border shadow-sm backdrop-blur-sm">
      <IconButton
        label={`Back to all ${groupNoun(groups)}`}
        icon={ArrowLeft}
        size="sm"
        onClick={onShowAll}
      />
    </div>
  );
}
