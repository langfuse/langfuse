import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { TabBar } from "@/src/components/design-system/TabBar/TabBar";
import { Copy, Pin, PinOff, Pencil, Save, Trash2 } from "@langfuse/icons";
import { type RouterOutputs } from "@/src/utils/api";

/**
 * The manage dialog is the only place to pin Messages again or to reach
 * custom views that are not on the tab bar. Creating a view stays on the
 * tab bar when Messages is already pinned and no custom views exist.
 * An unknown count (the list is still loading) keeps the action available.
 */
function shouldOfferManageSessionViews({
  customViewCount,
  isMessagesPinned,
}: {
  customViewCount: number | undefined;
  isMessagesPinned: boolean;
}): boolean {
  if (!isMessagesPinned) return true;
  if (customViewCount === undefined) return true;
  return customViewCount > 0;
}

export function SessionViewTabs({
  value,
  hasUnsavedView,
  isMessagesPinned,
  customViewCount,
  manageDialogMounted,
  savedViews,
  onManageViews,
  onUnpin,
  onRemoveUnsaved,
  onSaveUnsaved,
  onEditUnsaved,
  onValueChange,
  onCreate,
  canManageViews,
  onViewAction,
  onSetDefaultPin,
  leadingTab,
}: {
  leadingTab?: React.ComponentProps<typeof TabBar>["tabs"][number];
  value: string;
  hasUnsavedView: boolean;
  isMessagesPinned: boolean;
  /** Saved custom views in the project, including unpinned ones. Undefined while that list is loading. */
  customViewCount: number | undefined;
  /** Keeps the opener mounted until the manage dialog's close autofocus finishes. */
  manageDialogMounted: boolean;
  savedViews: (Pick<
    RouterOutputs["sessionViews"]["list"][number],
    "id" | "name" | "canEdit"
  > &
    Partial<
      Pick<
        RouterOutputs["sessionViews"]["list"][number],
        "isPinnedByDefaultForProject" | "ownership"
      >
    >)[];
  onManageViews: () => void;
  onUnpin: (id: string) => void;
  onRemoveUnsaved: () => void;
  onSaveUnsaved?: () => void;
  onEditUnsaved: () => void;
  onValueChange: (value: string) => void;
  onCreate: () => void;
  canManageViews: boolean;
  onSetDefaultPin?: (id: string, isPinnedByDefaultForProject: boolean) => void;
  onViewAction: (id: string, action: "edit" | "delete" | "duplicate") => void;
}) {
  return (
    <Tabs value={value} onValueChange={onValueChange}>
      <TabBar
        label="Session views"
        tabs={[
          ...(leadingTab ? [leadingTab] : []),
          ...(isMessagesPinned
            ? [
                {
                  value: "messages",
                  label: "Messages",
                  menu: {
                    label: "Messages options",
                    items: [
                      {
                        type: "item" as const,
                        id: "unpin",
                        title: "Unpin",
                        icon: PinOff,
                        onClick: () => onUnpin("messages"),
                      },
                      ...(canManageViews
                        ? [
                            {
                              type: "item" as const,
                              id: "duplicate",
                              title: "Duplicate",
                              icon: Copy,
                              onClick: () =>
                                onViewAction("messages", "duplicate"),
                            },
                          ]
                        : []),
                    ],
                  },
                },
              ]
            : []),
          ...savedViews.map((view) => ({
            value: view.id,
            label: view.name,
            noCapture: true,
            menu: {
              label: `${view.name} options`,
              items: [
                {
                  type: "item" as const,
                  id: "unpin",
                  title: "Unpin",
                  icon: PinOff,
                  onClick: () => onUnpin(view.id),
                },
                ...(onSetDefaultPin &&
                (view.ownership !== "PRIVATE" || view.canEdit)
                  ? [
                      {
                        type: "item" as const,
                        id: "set-default-pin",
                        title: view.isPinnedByDefaultForProject
                          ? "Remove default pin"
                          : "Pin by default",
                        icon: view.isPinnedByDefaultForProject ? PinOff : Pin,
                        onClick: () =>
                          onSetDefaultPin(
                            view.id,
                            !view.isPinnedByDefaultForProject,
                          ),
                      },
                    ]
                  : []),
                ...(canManageViews
                  ? [
                      {
                        type: "item" as const,
                        id: "edit",
                        title: "Edit",
                        disabled: !view.canEdit
                          ? {
                              reason:
                                "You don’t have permission to edit this view.",
                            }
                          : undefined,
                        icon: Pencil,
                        onClick: () => onViewAction(view.id, "edit"),
                      },
                      {
                        type: "item" as const,
                        id: "duplicate",
                        title: "Duplicate",
                        icon: Copy,
                        onClick: () => onViewAction(view.id, "duplicate"),
                      },
                      {
                        type: "item" as const,
                        id: "delete",
                        title: "Delete",
                        disabled: !view.canEdit
                          ? {
                              reason:
                                "You don’t have permission to delete this view.",
                            }
                          : undefined,
                        icon: Trash2,
                        variant: "destructive" as const,
                        onClick: () => onViewAction(view.id, "delete"),
                      },
                    ]
                  : []),
              ],
            },
          })),
          ...(hasUnsavedView
            ? [
                {
                  value: "unsaved",
                  label: "Unsaved view",
                  menu: {
                    label: "Unsaved view options",
                    items: [
                      ...(canManageViews && onSaveUnsaved
                        ? [
                            {
                              type: "item" as const,
                              id: "save",
                              title: "Save",
                              icon: Save,
                              onClick: onSaveUnsaved,
                            },
                          ]
                        : []),
                      {
                        type: "item" as const,
                        id: "edit",
                        title: "Edit",
                        icon: Pencil,
                        onClick: onEditUnsaved,
                      },
                      {
                        type: "item" as const,
                        id: "discard",
                        title: "Discard",
                        icon: Trash2,
                        variant: "destructive" as const,
                        onClick: onRemoveUnsaved,
                      },
                    ],
                  },
                },
              ]
            : []),
        ]}
        createAction={{ label: "Create custom view", onClick: onCreate }}
        manageAction={
          manageDialogMounted ||
          shouldOfferManageSessionViews({ customViewCount, isMessagesPinned })
            ? { label: "Manage views", onClick: onManageViews }
            : undefined
        }
      />
    </Tabs>
  );
}
