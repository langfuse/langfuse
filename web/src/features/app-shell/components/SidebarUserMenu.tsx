import { type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowUp10,
  BadgeCheck,
  HardDriveDownload,
  Info,
  Map,
  Newspaper,
} from "@langfuse/icons";
import { SiGithub } from "@langfuse/icons/si";
import { flushSync } from "react-dom";
import { Avatar } from "@/src/components/design-system/Avatar/Avatar";
import { useAppNavigation } from "@/src/components/nav/AppNavigationProvider";
import { VersionAttentionDot } from "@/src/components/nav/VersionAttentionDot";
import {
  describeVersionState,
  getVersionStatusDot,
  type SidebarVersionState,
} from "@/src/components/nav/versionState";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/src/components/ui/dropdown-menu";
import { assertUnreachable } from "@/src/utils/types";

import {
  useAppShellSidebar,
  useAppShellSidebarStoreApi,
} from "@/src/features/app-shell/contexts/AppShellSidebarProvider";

import { createSidebarMenuControls } from "@/src/features/app-shell/fns/createSidebarMenuControls";

export type SidebarUser = { name: string; email: string; avatar: string };

type UserNavigationItemBase = {
  name: string;
  content?: ReactNode;
};

type UserNavigationLeafItem = UserNavigationItemBase &
  (
    | {
        type: "action";
        onClick: () => void;
        /** Root dialogs open after transient navigation releases its focus and inert state. */
        handoff?: "dialog";
      }
    | {
        type: "link";
        href: string;
      }
  );

export type UserNavigationItem =
  | UserNavigationLeafItem
  | (UserNavigationItemBase & {
      type: "submenu";
      subItems: UserNavigationLeafItem[];
    });

function UserMenuItem({
  item,
  submenuSideOffset,
}: {
  item: UserNavigationItem;
  submenuSideOffset?: number;
}) {
  const navigation = useAppNavigation();
  if (item.type === "submenu") {
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          {item.content ?? item.name}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent sideOffset={submenuSideOffset}>
          {item.subItems.map((subItem) => (
            <UserMenuItem key={subItem.name} item={subItem} />
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  }

  if (item.type === "link") {
    return (
      <DropdownMenuItem asChild>
        <Link
          href={item.href}
          onNavigate={() => navigation?.closeTransientNavigation()}
        >
          {item.content ?? item.name}
        </Link>
      </DropdownMenuItem>
    );
  }

  if (item.type === "action") {
    return (
      <DropdownMenuItem
        onClick={() => {
          if (item.handoff === "dialog" && navigation) {
            flushSync(() => navigation.closeTransientNavigation());
          }
          item.onClick();
        }}
      >
        {item.content ?? item.name}
      </DropdownMenuItem>
    );
  }

  return assertUnreachable(item);
}

function VersionSubmenu({
  state,
  submenuSideOffset,
}: {
  state: SidebarVersionState;
  submenuSideOffset?: number;
}) {
  const details = describeVersionState(state);
  const statusDot = getVersionStatusDot(details);
  const { selfHostedPlanLabel, backgroundMigrationStatus, update } = details;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <span className="flex items-center gap-1.5">
          {details.versionText}
          {statusDot && <VersionAttentionDot {...statusDot} />}
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent sideOffset={submenuSideOffset}>
        {update ? (
          <>
            <DropdownMenuLabel>
              New {update.updateType} version: {update.latestRelease}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        ) : null}
        {!update && state.deployment === "self-hosted" ? (
          <>
            <DropdownMenuLabel>This is the latest release</DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        ) : null}
        {selfHostedPlanLabel && (
          <>
            <DropdownMenuLabel className="flex items-center font-normal">
              <BadgeCheck size="base" __rawClassName="mr-2" />
              {selfHostedPlanLabel.long}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem asChild>
          <Link
            href="https://github.com/langfuse/langfuse/releases"
            target="_blank"
          >
            <SiGithub size="base" color="default" __rawClassName="mr-2" />
            Releases
          </Link>
        </DropdownMenuItem>
        {state.deployment === "self-hosted" && (
          <DropdownMenuItem asChild>
            <Link href="/background-migrations">
              <ArrowUp10 size="base" color="default" __rawClassName="mr-2" />
              Background migrations
              {backgroundMigrationStatus && (
                <span className="ml-2 inline-flex">
                  <VersionAttentionDot
                    label="Background migration running"
                    tone="migration"
                  />
                </span>
              )}
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <Link href="https://langfuse.com/changelog" target="_blank">
            <Newspaper size="base" color="default" __rawClassName="mr-2" />
            Changelog
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="https://langfuse.com/roadmap" target="_blank">
            <Map size="base" color="default" __rawClassName="mr-2" />
            Roadmap
          </Link>
        </DropdownMenuItem>
        {state.deployment === "self-hosted" && (
          <DropdownMenuItem asChild>
            <Link href="https://langfuse.com/pricing-self-host" target="_blank">
              <Info size="base" color="default" __rawClassName="mr-2" />
              Compare versions
            </Link>
          </DropdownMenuItem>
        )}
        {update && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link
                href="https://langfuse.com/docs/deployment/self-host#update"
                target="_blank"
              >
                <HardDriveDownload
                  size="base"
                  color="default"
                  __rawClassName="mr-2"
                />
                Update
                {!backgroundMigrationStatus && (
                  <span className="ml-2 inline-flex">
                    <VersionAttentionDot
                      label="Update available"
                      tone={update.updateType}
                    />
                  </span>
                )}
              </Link>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** The account menu at the bottom of the sidebar. */
export function SidebarUserMenu({
  user,
  items,
  versionState,
  side,
  children,
}: {
  user: SidebarUser;
  items: UserNavigationItem[];
  versionState: SidebarVersionState;
  side: "right" | "top";
  children: (control: { Trigger: typeof DropdownMenuTrigger }) => ReactNode;
}) {
  const open = useAppShellSidebar((state) => state.activeMenu === "account");
  const store = useAppShellSidebarStoreApi();
  const { onOpenChange, onCloseAutoFocus } = createSidebarMenuControls(
    store,
    "account",
  );
  // The phone menu spans the screen, so its submenus open over it instead of beside it.
  const submenuSideOffset = side === "top" ? -208 : undefined;
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      {children({ Trigger: DropdownMenuTrigger })}
      <DropdownMenuContent
        onCloseAutoFocus={onCloseAutoFocus}
        className="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg"
        side={side}
        align="end"
        sideOffset={8}
      >
        <DropdownMenuLabel className="ph-no-capture p-0 font-normal">
          <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
            <Avatar
              size="md"
              shape="rounded"
              src={user.avatar}
              displayName={user.name}
              email={user.email}
              aria-hidden
            />
            <div className="grid flex-1 text-left text-sm leading-tight">
              <span className="truncate font-bold" title={user.name}>
                {user.name}
              </span>
              <span className="truncate text-xs" title={user.email}>
                {user.email}
              </span>
            </div>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <VersionSubmenu
          state={versionState}
          submenuSideOffset={submenuSideOffset}
        />
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {items.map((item) => (
            <UserMenuItem
              key={item.name}
              item={item}
              submenuSideOffset={submenuSideOffset}
            />
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
