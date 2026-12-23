import { Grip } from "@langfuse/icons";
import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { APP_SWITCHER_APPS } from "@/src/features/app-switcher/appSwitcherApps";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

/** Nine-dot button with the menu of ClickHouse products; the current app is marked and the others are links. */
export function AppSwitcher() {
  const capture = usePostHogClientCapture();

  const items: DropdownMenuItemDefinition[] = APP_SWITCHER_APPS.map((app) => {
    const item = {
      type: "item" as const,
      id: app.id,
      title: app.title,
      description: app.description,
    };
    return app.href === undefined
      ? { ...item, selected: true, onClick: () => undefined }
      : {
          ...item,
          href: app.href,
          onAfterNavigate: () =>
            capture("app_switcher:app_clicked", { app: app.id }),
        };
  });

  return (
    <DropdownMenu
      ariaLabel="Switch app"
      title="All ClickHouse products"
      items={items}
      width="wide"
      maxHeight="24rem"
      placement="bottom-start"
    >
      {({ getTriggerProps }) => (
        <IconButton
          icon={Grip}
          label="Switch app"
          size="sm"
          {...getTriggerProps()}
        />
      )}
    </DropdownMenu>
  );
}
