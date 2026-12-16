import { useState } from "react";
import { ArrowLeft, EyeIcon, EyeOff } from "@langfuse/icons";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { FloatingController } from "@/src/components/design-system/FloatingController/FloatingController";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { cn } from "@/src/utils/tailwind";
import { type TopicDisplay } from "./prepare-topic-display";
import { groupNoun } from "./TopicGroupRail";
import { topicValue } from "./topic-value-display";
import {
  type TopicGroupControls,
  type TopicGroupDisplay,
  type TopicGroupLayout,
} from "./topic-groups";

type TopicGroupsMenuProps = {
  groups: TopicGroupDisplay[];
  /** All traces in the window; shares are of this. */
  total: number;
  controls: TopicGroupControls;
  unassigned?: TopicDisplay;
  /** The layout toggle only applies to the treemap. */
  showLayout: boolean;
  /** E.g. "Clusters processed 4h ago"; it moves here from the toolbar. */
  status?: string;
};

/** One toolbar button for the user's own view of a map's groups; it never changes the facet's defaults. */
export function TopicGroupsMenu({
  groups,
  total,
  controls,
  unassigned,
  showLayout,
  status,
}: TopicGroupsMenuProps) {
  const [open, setOpen] = useState(false);
  const value = (count: number) => topicValue(count, total).primary;
  const noun = groupNoun(groups);
  const title = noun === "labels" ? "Labels" : "Groups";
  // Generated groups can be switched off for a flat topic list; labels always group.
  const canUngroup = noun === "groups";
  const { grouped } = controls;
  const hasLayout = showLayout && grouped;
  const shownCount = groups.filter((group) =>
    controls.shownGroupIds.has(group.id),
  ).length;
  const openGroup = grouped
    ? groups.find((group) => group.id === controls.openGroupId)
    : undefined;
  const summary = grouped ? `${shownCount} of ${groups.length} shown` : "off";
  return (
    <span className="ph-no-capture flex shrink-0 items-center gap-1">
      <FloatingController
        open={open}
        onOpenChange={setOpen}
        interaction="click"
        placement="bottom-end"
        isScrollable
        renderContent={(floatingProps) => (
          <div
            {...floatingProps}
            aria-label={`${title} shown in the map`}
            className="ph-no-capture bg-popover text-popover-foreground z-50 flex max-h-[min(32rem,var(--available-height,32rem))] w-90 max-w-[calc(100vw-2rem)] flex-col overflow-y-auto rounded-lg border p-3 text-sm shadow-md"
          >
            {(canUngroup || hasLayout) && (
              <div className="flex flex-col gap-2 border-b pb-3">
                {canUngroup && (
                  <div className="flex items-center justify-between gap-3">
                    <span>Topics</span>
                    <Tabs
                      value={grouped ? "grouped" : "flat"}
                      onValueChange={(value) =>
                        controls.setGrouped(value === "grouped")
                      }
                    >
                      <Tabs.List
                        variant="inset"
                        size="sm"
                        aria-label="Topic grouping"
                      >
                        <Tabs.Trigger value="grouped" label="Grouped" />
                        <Tabs.Trigger value="flat" label="Flat" />
                      </Tabs.List>
                    </Tabs>
                  </div>
                )}
                {hasLayout && (
                  <div className="flex items-center justify-between gap-3">
                    <span>Treemap layout</span>
                    <Tabs
                      value={controls.layout}
                      onValueChange={(value) =>
                        controls.setLayout(value as TopicGroupLayout)
                      }
                    >
                      <Tabs.List
                        variant="inset"
                        size="sm"
                        aria-label="Treemap layout"
                      >
                        <Tabs.Trigger value="groups" label={`${title} first`} />
                        <Tabs.Trigger value="topics" label="All topics" />
                      </Tabs.List>
                    </Tabs>
                  </div>
                )}
              </div>
            )}
            {grouped && (
              <div
                className={cn(
                  "text-muted-foreground pb-1 text-xs",
                  (canUngroup || hasLayout) && "pt-3",
                )}
              >
                <span>{title} · click a name to open it</span>
              </div>
            )}
            {openGroup && (
              <button
                type="button"
                onClick={() => {
                  controls.openGroup(null);
                  setOpen(false);
                }}
                className="hover:text-foreground flex items-center gap-2 py-1 text-left hover:underline"
              >
                <ArrowLeft size="sm" aria-hidden />
                All {noun}
              </button>
            )}
            {grouped && (
              <ul className="flex flex-col">
                {groups.map((group) => {
                  const shown = controls.shownGroupIds.has(group.id);
                  return (
                    <MenuRow
                      key={group.id}
                      name={group.name}
                      color={group.color}
                      value={value(group.count)}
                      shown={shown}
                      onOpen={() => {
                        controls.openGroup(group.id);
                        setOpen(false);
                      }}
                      onShownChange={(next) =>
                        controls.setGroupShown(group.id, next)
                      }
                    />
                  );
                })}
              </ul>
            )}
            {unassigned && (
              <ul
                className={cn("flex flex-col pt-1", grouped && "mt-1 border-t")}
              >
                <MenuRow
                  name={unassigned.name}
                  color={unassigned.color}
                  value={value(unassigned.count)}
                  shown={controls.showUnassigned}
                  onShownChange={controls.setShowUnassigned}
                />
              </ul>
            )}
            <div className="text-muted-foreground mt-2 flex flex-col gap-1 border-t pt-2 text-xs">
              {status && <span>{status}</span>}
              <span className="flex items-center justify-between gap-3">
                <span>Only changes your view</span>
                <InlineButton
                  text="Reset to default"
                  onClick={() => {
                    controls.reset();
                    setOpen(false);
                  }}
                />
              </span>
            </div>
          </div>
        )}
      >
        {({ getTriggerProps }) => (
          <button
            {...getTriggerProps()}
            type="button"
            className="text-foreground hover:bg-accent focus-visible:ring-ring inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-bold whitespace-nowrap focus-visible:ring-2 focus-visible:outline-hidden"
          >
            {title}:{" "}
            {openGroup ? (
              <span className="flex max-w-48 min-w-0 items-center gap-1.5">
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: openGroup.color }}
                />
                <span className="truncate" title={openGroup.name}>
                  {openGroup.name}
                </span>
              </span>
            ) : (
              summary
            )}
            <DropdownIndicator />
          </button>
        )}
      </FloatingController>
    </span>
  );
}

function MenuRow({
  name,
  color,
  value,
  shown,
  onOpen,
  onShownChange,
}: {
  name: string;
  color: string;
  value: string;
  shown: boolean;
  onOpen?: () => void;
  onShownChange: (shown: boolean) => void;
}) {
  const label = (
    <span className="flex min-w-0 items-center gap-2">
      <span
        aria-hidden
        className={cn("size-2.5 shrink-0 rounded-xs", !shown && "opacity-40")}
        style={{ backgroundColor: color }}
      />
      <span className="truncate" title={name}>
        {name}
      </span>
    </span>
  );
  return (
    <li
      className={cn(
        "flex items-center gap-3 py-1",
        !shown && "text-muted-foreground",
      )}
    >
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="hover:text-foreground min-w-0 flex-1 text-left hover:underline"
        >
          {label}
        </button>
      ) : (
        <span className="min-w-0 flex-1">{label}</span>
      )}
      <span className="text-muted-foreground shrink-0 font-mono text-xs">
        {value}
      </span>
      <IconButton
        label={shown ? `Hide ${name} from map` : `Show ${name} in map`}
        icon={shown ? EyeIcon : EyeOff}
        size="sm"
        onClick={() => onShownChange(!shown)}
      />
    </li>
  );
}
