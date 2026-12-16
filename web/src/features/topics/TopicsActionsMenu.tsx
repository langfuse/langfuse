import { MessageSquare, Pencil } from "@langfuse/icons";
import { HeaderActionMenuRow } from "@/src/components/HeaderActionMenuRow";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { type TopicsActions } from "./prepare-topics-actions";

export function TopicsActionsMenu({
  actions,
  closeMenu,
}: {
  actions: TopicsActions;
  closeMenu: (options?: { handoffFocus?: boolean }) => void;
}) {
  const { display } = actions;
  const DisplayIcon = display.icon;
  return (
    <>
      {actions.editRun && (
        <HeaderActionMenuRow
          label="Edit map"
          icon={<Pencil size="base" color="default" />}
          disabled={Boolean(actions.editRun.disabledReason)}
          disabledReason={actions.editRun.disabledReason}
          onClick={() => {
            closeMenu();
            actions.editRun?.onSelect();
          }}
        />
      )}
      {actions.menu.map((action) => {
        const Icon = action.icon;
        function select() {
          closeMenu({ handoffFocus: action.id === "history" });
          action.onSelect();
        }
        return (
          <HeaderActionMenuRow
            key={action.id}
            label={action.label}
            icon={<Icon size="base" color="default" />}
            badge={
              action.badge ? <Badge text={action.badge} size="sm" /> : undefined
            }
            disabled={Boolean(action.disabledReason)}
            disabledReason={action.disabledReason}
            onClick={select}
          />
        );
      })}
      {actions.refreshSelected && (
        <HeaderActionMenuRow
          label={actions.refreshSelected.label}
          icon={<actions.refreshSelected.icon size="base" color="default" />}
          disabled={Boolean(actions.refreshSelected.disabledReason)}
          disabledReason={actions.refreshSelected.disabledReason}
          onClick={() => {
            closeMenu();
            actions.refreshSelected?.onSelect();
          }}
        />
      )}
      <HeaderActionMenuRow
        label={display.label}
        icon={<DisplayIcon size="base" color="default" />}
        badge={<Badge text={display.checked ? "On" : "Off"} size="sm" />}
        aria-pressed={display.checked}
        onClick={() => display.onCheckedChange(!display.checked)}
      />
      {actions.giveFeedback && (
        <HeaderActionMenuRow
          label="Give feedback"
          icon={<MessageSquare size="base" color="default" />}
          onClick={() => {
            closeMenu();
            actions.giveFeedback?.();
          }}
        />
      )}
      {actions.deleteSelected && (
        <HeaderActionMenuRow
          label={actions.deleteSelected.label}
          icon={<actions.deleteSelected.icon size="base" color="destructive" />}
          variant="destructive"
          disabled={Boolean(actions.deleteSelected.disabledReason)}
          disabledReason={actions.deleteSelected.disabledReason}
          onClick={() => {
            closeMenu();
            actions.deleteSelected?.onSelect();
          }}
        />
      )}
    </>
  );
}
