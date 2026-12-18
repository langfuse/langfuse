import { Grip } from "@langfuse/icons";
import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { env } from "@/src/env.mjs";
import { APP_SWITCHER_APPS } from "@/src/features/app-switcher/appSwitcherApps";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

/** Nine-dot button with the menu of ClickHouse apps; the current app is marked and the others are links. */
export function AppSwitcher() {
  const capture = usePostHogClientCapture();
  const basePath = env.NEXT_PUBLIC_BASE_PATH ?? "";

  const items: DropdownMenuItemDefinition[] = APP_SWITCHER_APPS.map((app) => {
    const item = {
      type: "item" as const,
      id: app.id,
      title: app.title,
      description: app.description,
      badge: app.logo ? (
        <>
          <img
            src={`${basePath}${app.logo.src}`}
            alt={app.logo.alt}
            width={app.logo.width}
            height={app.logo.height}
            className="dark:hidden"
          />
          <img
            src={`${basePath}${app.logo.darkSrc}`}
            alt={app.logo.alt}
            width={app.logo.width}
            height={app.logo.height}
            className="hidden dark:block"
          />
        </>
      ) : undefined,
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
