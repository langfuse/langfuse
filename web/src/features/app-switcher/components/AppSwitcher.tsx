import { Grip } from "@langfuse/icons";
import { useState } from "react";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { FloatingController } from "@/src/components/design-system/FloatingController/FloatingController";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { env } from "@/src/env.mjs";
import { APP_SWITCHER_APPS } from "@/src/features/app-switcher/appSwitcherApps";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { cn } from "@/src/utils/tailwind";

const rowClassName =
  "hover:bg-accent focus-visible:bg-accent flex items-center gap-3 rounded-sm px-2 py-1.5 text-left outline-hidden";

/** Nine-dot button with the menu of ClickHouse apps; the current app is marked and the others are links. */
export function AppSwitcher() {
  const [open, setOpen] = useState(false);
  const capture = usePostHogClientCapture();
  const basePath = env.NEXT_PUBLIC_BASE_PATH ?? "";

  return (
    <FloatingController
      open={open}
      onOpenChange={setOpen}
      interaction="click"
      placement="bottom-start"
      aria-label="Switch app"
      renderContent={(props) => (
        <div
          {...props}
          className="bg-popover text-popover-foreground flex w-72 flex-col gap-0.5 rounded-md border p-1 shadow-md"
        >
          <div className="flex px-2 pt-1.5 pb-1">
            <FeatureReleaseStatus status="internal" />
          </div>
          {APP_SWITCHER_APPS.map((app) => {
            const content = (
              <>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-bold">{app.title}</span>
                  <span className="text-muted-foreground text-xs leading-4">
                    {app.description}
                  </span>
                </span>
                {app.logo ? (
                  <>
                    <img
                      src={`${basePath}${app.logo.src}`}
                      alt={app.logo.alt}
                      width={app.logo.width}
                      height={app.logo.height}
                      className="shrink-0 dark:hidden"
                    />
                    <img
                      src={`${basePath}${app.logo.darkSrc}`}
                      alt={app.logo.alt}
                      width={app.logo.width}
                      height={app.logo.height}
                      className="hidden shrink-0 dark:block"
                    />
                  </>
                ) : null}
              </>
            );
            return app.href === undefined ? (
              <button
                key={app.id}
                type="button"
                aria-current="true"
                className={cn(rowClassName, "bg-accent")}
                onClick={() => setOpen(false)}
              >
                {content}
              </button>
            ) : (
              <a
                key={app.id}
                href={app.href}
                className={rowClassName}
                onClick={() =>
                  capture("app_switcher:app_clicked", { app: app.id })
                }
              >
                {content}
              </a>
            );
          })}
        </div>
      )}
    >
      {({ getTriggerProps }) => (
        <IconButton
          icon={Grip}
          label="Switch app"
          size="sm"
          {...getTriggerProps()}
        />
      )}
    </FloatingController>
  );
}
