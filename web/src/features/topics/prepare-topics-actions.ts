import { type TopicRuleMap } from "./topic-maps";
import {
  CalendarRange,
  Eye,
  History,
  Plus,
  RefreshCw,
  Settings,
  Trash2,
  type IconComponent,
} from "@langfuse/icons";

export type AutomaticProcessingState =
  | { status: "unconfigured" }
  | { status: "off" }
  | { status: "on" }
  | { status: "paused"; shortLabel: string };

type TopicAction = {
  id: "new-map" | "new-snapshot" | "configure" | "history" | "refresh-map";
  label: string;
  icon: IconComponent;
  onSelect: () => void;
  disabledReason?: string;
  badge?: string;
};

export const NO_WRITE_ACCESS = "You need permission to edit Topics.";

function createDisabledReason(
  state: AutomaticProcessingState,
  kind: "live maps" | "snapshots",
) {
  if (state.status === "unconfigured") return "Set up Topics first.";
  if (state.status === "paused") return "Topics is paused.";
  if (state.status === "off")
    return `Turn on Topics in Settings to create ${kind}.`;
  return undefined;
}

const minutesUntil = (ms: number) => Math.max(1, Math.ceil(ms / 60_000));

/** Why the selected map can't be refreshed now; undefined when it can. */
export function refreshMapDisabledReason({
  canWrite,
  state,
  rule,
  setupActive,
  now,
}: {
  canWrite: boolean;
  state: AutomaticProcessingState;
  rule: Pick<TopicRuleMap, "enabled" | "refresh">;
  setupActive: boolean;
  now: number;
}) {
  if (!canWrite) return NO_WRITE_ACCESS;
  if (state.status === "paused") return "Topics is paused.";
  if (state.status !== "on")
    return "Turn on Topics in Settings to refresh this map.";
  if (rule.enabled === false)
    return "Turn on live updates to refresh this map.";
  if (setupActive) return "This map's first topics are still being built.";
  if (rule.refresh.running) return "This map is being refreshed.";
  const availableAt = rule.refresh.availableAt
    ? Date.parse(rule.refresh.availableAt)
    : 0;
  if (availableAt > now)
    return `Refreshed recently. Available again in ${minutesUntil(availableAt - now)} min.`;
  return undefined;
}

/**
 * One action policy for the Edit map button, the map picker and both
 * overflow-menu presentations. Creating and refreshing maps live in the map
 * picker, so the overflow menu keeps page-wide actions; it offers creating
 * only while the picker is hidden, e.g. during onboarding.
 */
export function prepareTopicsActions({
  automaticProcessing,
  canWrite,
  configureAvailable,
  onConfigure,
  onHistory,
  onNewMap,
  onNewSnapshot,
  mapDisabledReason,
  onEditRun,
  onRefreshSelected,
  onDeleteSelected,
  refreshMap,
  mapPickerShown,
  showUnassigned,
  onShowUnassignedChange,
  onGiveFeedback,
}: {
  automaticProcessing: { state: AutomaticProcessingState; saving: boolean };
  canWrite: boolean;
  configureAvailable: boolean;
  onConfigure: () => void;
  onHistory: () => void;
  /** Opens New map and New snapshot; disabled without write access. */
  onNewMap?: () => void;
  onNewSnapshot?: () => void;
  /** Why no further map can be created, e.g. the project's limit. */
  mapDisabledReason?: string;
  /** Opens the selected map's settings; absent for snapshots. */
  onEditRun?: () => void;
  /** Refreshes the currently selected live map from the page header menu. */
  onRefreshSelected?: { onSelect: () => void; disabledReason?: string };
  /** Deletes the currently selected live map or snapshot from the page header menu. */
  onDeleteSelected?: { label: string; onSelect: () => void };
  /** Refreshes a live map, e.g. the one the map picker previews. */
  refreshMap?: (rule: TopicRuleMap) => {
    onSelect: () => void;
    disabledReason?: string;
  };
  /** The map picker, which carries New map and New snapshot, is on screen. */
  mapPickerShown: boolean;
  showUnassigned: boolean;
  onShowUnassignedChange: (show: boolean) => void;
  /** Opens the support form as Topics feedback. */
  onGiveFeedback?: () => void;
}) {
  const { state } = automaticProcessing;
  const editDisabledReason = canWrite ? undefined : NO_WRITE_ACCESS;
  const menu: TopicAction[] = [
    {
      id: "history",
      label: "Snapshot history",
      icon: History,
      onSelect: onHistory,
    },
    {
      id: "configure",
      label: "Settings",
      icon: Settings,
      disabledReason: configureAvailable
        ? undefined
        : "Topics settings are still loading.",
      onSelect: onConfigure,
    },
    ...(onRefreshSelected
      ? [
          {
            id: "refresh-map" as const,
            label: "Refresh map",
            icon: RefreshCw,
            disabledReason: onRefreshSelected.disabledReason,
            onSelect: onRefreshSelected.onSelect,
          },
        ]
      : []),
  ];
  const display = {
    id: "show-unassigned",
    label: "Show unassigned",
    icon: Eye,
    checked: showUnassigned,
    onCheckedChange: onShowUnassignedChange,
  } as const;
  const newMap = onNewMap
    ? {
        onSelect: onNewMap,
        disabledReason: !canWrite
          ? NO_WRITE_ACCESS
          : (createDisabledReason(state, "live maps") ?? mapDisabledReason),
      }
    : null;
  const newSnapshot = onNewSnapshot
    ? {
        onSelect: onNewSnapshot,
        disabledReason: !canWrite
          ? NO_WRITE_ACCESS
          : createDisabledReason(state, "snapshots"),
      }
    : null;
  if (!mapPickerShown) {
    const create: TopicAction[] = [];
    if (newMap)
      create.push({
        id: "new-map",
        label: "New live map",
        icon: Plus,
        ...newMap,
      });
    if (newSnapshot)
      create.push({
        id: "new-snapshot",
        label: "New snapshot",
        icon: CalendarRange,
        ...newSnapshot,
      });
    menu.unshift(...create);
  }
  const editRun = onEditRun
    ? { onSelect: onEditRun, disabledReason: editDisabledReason }
    : null;
  const deleteSelected = onDeleteSelected
    ? {
        id: "delete-selected" as const,
        label: onDeleteSelected.label,
        icon: Trash2,
        onSelect: onDeleteSelected.onSelect,
        disabledReason: editDisabledReason,
      }
    : null;
  return {
    editRun,
    deleteSelected,
    newMap,
    newSnapshot,
    refreshMap: refreshMap ?? null,
    menu,
    display,
    giveFeedback: onGiveFeedback ?? null,
  };
}

export type TopicsActions = ReturnType<typeof prepareTopicsActions>;
