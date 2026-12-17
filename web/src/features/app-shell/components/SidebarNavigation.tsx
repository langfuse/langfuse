import motion from "./sidebarMotion.module.css";
import { cn } from "@/src/utils/tailwind";
import { useId } from "react";
import { useSidebarSurface } from "@/src/features/app-shell/contexts/SidebarSurfaceProvider";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { SidebarNavItem } from "@/src/components/nav/SidebarNavItem";
import { type RouteGroup } from "@/src/components/layouts/routes";
import { type NavigationItem } from "@/src/components/layouts/utilities/routes";
import { useAppShellSidebarActions } from "@/src/features/app-shell/contexts/AppShellSidebarProvider";

type GroupedNavigationItems = {
  ungrouped: NavigationItem[];
  grouped: Partial<Record<RouteGroup, NavigationItem[]>> | null;
};

function NavigationItemLabel({ label }: { label: NavigationItem["label"] }) {
  return typeof label === "string" ? (
    <span className="rounded-sm border px-1 py-0.5 text-xs leading-none">
      {label}
    </span>
  ) : (
    label
  );
}

function NavigationEntry({
  item,
  isCollapsed,
}: {
  item: NavigationItem;
  isCollapsed: boolean;
}) {
  const { close } = useAppShellSidebarActions();
  if (item.menuNode) return item.menuNode({ isCollapsed });
  if (item.disabledReason) {
    return (
      <Tooltip
        label={item.disabledReason}
        placement="right"
        hoverableContent={false}
      >
        {({ getTriggerProps }) => (
          <span
            {...getTriggerProps()}
            tabIndex={0}
            role="link"
            aria-disabled="true"
            aria-label={`${item.title}: ${item.disabledReason}`}
            className="block opacity-50"
          >
            <SidebarNavItem.Button
              isCollapsed={isCollapsed}
              disabled
              leading={item.icon ? <item.icon size="base" /> : null}
              label={item.title}
            />
          </span>
        )}
      </Tooltip>
    );
  }
  return (
    <SidebarNavItem
      isCollapsed={isCollapsed}
      href={item.url}
      onNavigate={close}
      isActive={item.isActive}
      opensInNewTab={item.newTab === true}
      leading={item.icon ? <item.icon size="base" /> : null}
      label={item.title}
      external={item.external}
      labelBadge={
        item.label ? <NavigationItemLabel label={item.label} /> : undefined
      }
    />
  );
}

/**
 * `left-3.5` puts the guide line 1px left of the centre of the 30px icon lane, under the parent icon.
 * The clipping wrapper is 2px larger than the list so the rows' focus ring fits inside it.
 */
function NavigationSubLinks({
  links,
  isCollapsed,
}: {
  links: NonNullable<NavigationItem["sidebarLinks"]>;
  isCollapsed: boolean;
}) {
  const { close } = useAppShellSidebarActions();
  return (
    <div
      className={motion.expandedSection}
      data-collapsed={isCollapsed}
      data-sidebar-expanded-only=""
      inert={isCollapsed}
    >
      <div
        className={cn(
          motion.sectionContent,
          motion.label,
          "-mx-0.5 -mb-0.5 px-0.5 pb-0.5",
        )}
      >
        <ul className="ph-no-capture before:border-sidebar-border relative mt-0.5 flex flex-col gap-0.5 before:pointer-events-none before:absolute before:inset-y-0 before:left-3.5 before:border-l before:mask-y-from-85%">
          {links.map((link) => (
            <li key={link.url}>
              <SidebarNavItem
                isCollapsed={isCollapsed}
                href={link.url}
                onNavigate={close}
                isActive={false}
                opensInNewTab={false}
                leading={null}
                label={link.title}
              />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function NavigationList({
  items,
  isCollapsed,
}: {
  items: NavigationItem[];
  isCollapsed: boolean;
}) {
  return (
    <ul className="flex flex-col gap-0.5 pt-1">
      {items.map((item) => (
        <li key={`${item.title}:${item.url}`}>
          <NavigationEntry item={item} isCollapsed={isCollapsed} />
          {item.sidebarLinks ? (
            <NavigationSubLinks
              links={item.sidebarLinks}
              isCollapsed={isCollapsed}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function NavigationGroup({
  title,
  items,
  isCollapsed,
}: {
  title: string;
  items: NavigationItem[];
  isCollapsed: boolean;
}) {
  const headingId = useId();
  return (
    <div role="group" aria-labelledby={headingId} className="py-1">
      <div id={headingId} className={motion.groupHeading}>
        <span
          className={cn(
            "text-sidebar-foreground/70 text-xs font-bold",
            motion.groupCaption,
            motion.label,
          )}
        >
          {title}
        </span>
      </div>
      <NavigationList items={items} isCollapsed={isCollapsed} />
    </div>
  );
}

/**
 * Renders a section of the route config (`ROUTES`), already filtered for
 * permissions, entitlements, flags and UI customization by
 * `useFilteredNavigation`.
 */
export function SidebarNavigation({
  label,
  items,
}: {
  label: string;
  items: GroupedNavigationItems;
}) {
  const isCollapsed = useSidebarSurface() === "collapsed";
  return (
    <nav aria-label={label} className="flex min-w-12 flex-col px-2">
      {items.ungrouped.length > 0 ? (
        <div className="py-1">
          <NavigationList items={items.ungrouped} isCollapsed={isCollapsed} />
        </div>
      ) : null}
      {Object.entries(items.grouped ?? {}).map(([group, groupItems]) => (
        <NavigationGroup
          key={group}
          title={group}
          items={groupItems}
          isCollapsed={isCollapsed}
        />
      ))}
    </nav>
  );
}
