import { type ComponentProps, type ReactNode } from "react";
import {
  Content as RadixMenuContent,
  Group as SidebarUserMenuGroup,
  Item as RadixMenuItem,
  Label as RadixMenuLabel,
  Portal as RadixMenuPortal,
  Root as SidebarUserMenuRoot,
  Separator as RadixMenuSeparator,
  Sub as SidebarUserMenuSub,
  SubContent as RadixMenuSubContent,
  SubTrigger as RadixMenuSubTrigger,
  Trigger as SidebarUserMenuTrigger,
} from "@radix-ui/react-dropdown-menu";
import Link from "next/link";
import {
  ArrowUp10,
  BadgeCheck,
  Check,
  Copy,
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
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { useLayerContainer } from "@/src/context/LayerContext/useLayerContainer.pure";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";
import {
  describeMissingInstanceId,
  useSelfHostedInstanceId,
  type SelfHostedInstanceIdState,
} from "@/src/features/telemetry/useSelfHostedInstanceId";
import { cn } from "@/src/utils/tailwind";
import { assertUnreachable } from "@/src/utils/types";

import {
  useAppShellSidebar,
  useAppShellSidebarStoreApi,
} from "@/src/features/app-shell/contexts/AppShellSidebarProvider";

import { createSidebarMenuControls } from "@/src/features/app-shell/fns/createSidebarMenuControls";

const MENU_SURFACE_CLASS_NAME =
  "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 overflow-hidden border p-1";

const MENU_ROW_CLASS_NAME =
  "focus:bg-accent flex cursor-pointer items-center rounded-sm px-2 py-1.5 text-sm outline-hidden select-none";

function SidebarUserMenuItem(
  props: Pick<
    ComponentProps<typeof RadixMenuItem>,
    "asChild" | "children" | "onClick"
  >,
) {
  return (
    <RadixMenuItem
      {...props}
      className={cn(
        MENU_ROW_CLASS_NAME,
        "focus:text-accent-foreground relative transition-colors data-disabled:pointer-events-none data-disabled:opacity-50",
      )}
    />
  );
}

function SidebarUserMenuSubTrigger({ children }: { children: ReactNode }) {
  return (
    <RadixMenuSubTrigger
      className={cn(MENU_ROW_CLASS_NAME, "data-[state=open]:bg-accent")}
    >
      {children}
      <span className="ml-auto flex">
        <DropdownIndicator direction="right" />
      </span>
    </RadixMenuSubTrigger>
  );
}

function SidebarUserMenuSubContent({
  children,
  sideOffset,
}: Pick<
  ComponentProps<typeof RadixMenuSubContent>,
  "children" | "sideOffset"
>) {
  return (
    <RadixMenuSubContent
      sideOffset={sideOffset}
      className={cn(MENU_SURFACE_CLASS_NAME, "min-w-32 rounded-md shadow-lg")}
    >
      {children}
    </RadixMenuSubContent>
  );
}

const sidebarUserMenuLabelStyles = {
  default: "px-2 py-1.5 text-sm font-bold",
  userHeader: "ph-no-capture p-0 text-sm font-normal",
  icon: "flex items-center px-2 py-1.5 text-sm font-normal",
};

function SidebarUserMenuLabel({
  variant,
  children,
}: {
  variant: keyof typeof sidebarUserMenuLabelStyles;
  children: ComponentProps<typeof RadixMenuLabel>["children"];
}) {
  return (
    <RadixMenuLabel className={sidebarUserMenuLabelStyles[variant]}>
      {children}
    </RadixMenuLabel>
  );
}

function SidebarUserMenuSeparator() {
  return <RadixMenuSeparator className="bg-border -mx-1 my-1 h-px" />;
}

function SidebarUserMenuContent(
  props: Pick<
    ComponentProps<typeof RadixMenuContent>,
    "children" | "onCloseAutoFocus" | "side"
  >,
) {
  const container = useLayerContainer("popover");

  return (
    <RadixMenuPortal container={container}>
      <RadixMenuContent
        {...props}
        align="end"
        sideOffset={8}
        className={cn(
          MENU_SURFACE_CLASS_NAME,
          "w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg shadow-md",
        )}
      />
    </RadixMenuPortal>
  );
}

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
      <SidebarUserMenuSub>
        <SidebarUserMenuSubTrigger>
          {item.content ?? item.name}
        </SidebarUserMenuSubTrigger>
        <SidebarUserMenuSubContent sideOffset={submenuSideOffset}>
          {item.subItems.map((subItem) => (
            <UserMenuItem key={subItem.name} item={subItem} />
          ))}
        </SidebarUserMenuSubContent>
      </SidebarUserMenuSub>
    );
  }

  if (item.type === "link") {
    return (
      <SidebarUserMenuItem asChild>
        <Link
          href={item.href}
          onNavigate={() => navigation?.closeTransientNavigation()}
        >
          {item.content ?? item.name}
        </Link>
      </SidebarUserMenuItem>
    );
  }

  if (item.type === "action") {
    return (
      <SidebarUserMenuItem
        onClick={() => {
          if (item.handoff === "dialog" && navigation) {
            flushSync(() => navigation.closeTransientNavigation());
          }
          item.onClick();
        }}
      >
        {item.content ?? item.name}
      </SidebarUserMenuItem>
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
    <SidebarUserMenuSub>
      <SidebarUserMenuSubTrigger>
        <span className="flex items-center gap-1.5">
          {details.versionText}
          {statusDot && <VersionAttentionDot {...statusDot} />}
        </span>
      </SidebarUserMenuSubTrigger>
      <SidebarUserMenuSubContent sideOffset={submenuSideOffset}>
        {update ? (
          <>
            <SidebarUserMenuLabel variant="default">
              New {update.updateType} version: {update.latestRelease}
            </SidebarUserMenuLabel>
            <SidebarUserMenuSeparator />
          </>
        ) : null}
        {!update && state.deployment === "self-hosted" ? (
          <>
            <SidebarUserMenuLabel variant="default">
              This is the latest release
            </SidebarUserMenuLabel>
            <SidebarUserMenuSeparator />
          </>
        ) : null}
        {selfHostedPlanLabel && (
          <>
            <SidebarUserMenuLabel variant="icon">
              <BadgeCheck size="base" __rawClassName="mr-2" />
              {selfHostedPlanLabel.long}
            </SidebarUserMenuLabel>
            <SidebarUserMenuSeparator />
          </>
        )}
        <SidebarUserMenuItem asChild>
          <Link
            href="https://github.com/langfuse/langfuse/releases"
            target="_blank"
          >
            <SiGithub size="base" color="default" __rawClassName="mr-2" />
            Releases
          </Link>
        </SidebarUserMenuItem>
        {state.deployment === "self-hosted" && (
          <SidebarUserMenuItem asChild>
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
          </SidebarUserMenuItem>
        )}
        <SidebarUserMenuItem asChild>
          <Link href="https://langfuse.com/changelog" target="_blank">
            <Newspaper size="base" color="default" __rawClassName="mr-2" />
            Changelog
          </Link>
        </SidebarUserMenuItem>
        <SidebarUserMenuItem asChild>
          <Link href="https://langfuse.com/roadmap" target="_blank">
            <Map size="base" color="default" __rawClassName="mr-2" />
            Roadmap
          </Link>
        </SidebarUserMenuItem>
        {state.deployment === "self-hosted" && (
          <SidebarUserMenuItem asChild>
            <Link href="https://langfuse.com/pricing-self-host" target="_blank">
              <Info size="base" color="default" __rawClassName="mr-2" />
              Compare versions
            </Link>
          </SidebarUserMenuItem>
        )}
        {update && (
          <>
            <SidebarUserMenuSeparator />
            <SidebarUserMenuItem asChild>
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
            </SidebarUserMenuItem>
          </>
        )}
      </SidebarUserMenuSubContent>
    </SidebarUserMenuSub>
  );
}

/** Muted, copyable instance id row; selecting it copies the id and keeps the menu open. */
function InstanceIdMenuRow({ state }: { state: SelfHostedInstanceIdState }) {
  const { copy, isCopied } = useCopyToClipboard();
  if (state.status !== "available") {
    return (
      <RadixMenuLabel
        className="text-muted-foreground grid gap-0.5 px-2 py-1.5 text-xs font-normal"
        aria-busy={state.status === "loading"}
      >
        <span>Instance ID</span>
        {state.status === "loading" ? (
          <span
            className="font-mono"
            aria-label={describeMissingInstanceId(state)}
          >
            <SkeletonText length={36} />
          </span>
        ) : (
          <span>{describeMissingInstanceId(state)}</span>
        )}
      </RadixMenuLabel>
    );
  }
  return (
    <RadixMenuItem
      aria-label={
        isCopied
          ? `Copied instance ID ${state.instanceId}`
          : `Copy instance ID ${state.instanceId}`
      }
      onSelect={(event) => {
        event.preventDefault();
        copy(state.instanceId).catch(() => {});
      }}
      className={cn(
        MENU_ROW_CLASS_NAME,
        "text-muted-foreground focus:text-accent-foreground items-start gap-2 text-xs",
      )}
    >
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span>{isCopied ? "Copied instance ID" : "Instance ID"}</span>
        <span className="font-mono break-all">{state.instanceId}</span>
      </span>
      {isCopied ? <Check size="sm" /> : <Copy size="sm" />}
    </RadixMenuItem>
  );
}

function SelfHostedInstanceIdMenuRow() {
  const state = useSelfHostedInstanceId();
  return <InstanceIdMenuRow state={state} />;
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
  children: (control: { Trigger: typeof SidebarUserMenuTrigger }) => ReactNode;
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
    <SidebarUserMenuRoot open={open} onOpenChange={onOpenChange}>
      {children({ Trigger: SidebarUserMenuTrigger })}
      <SidebarUserMenuContent onCloseAutoFocus={onCloseAutoFocus} side={side}>
        <SidebarUserMenuLabel variant="userHeader">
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
        </SidebarUserMenuLabel>
        <SidebarUserMenuSeparator />
        <VersionSubmenu
          state={versionState}
          submenuSideOffset={submenuSideOffset}
        />
        {versionState.deployment === "self-hosted" && (
          <SelfHostedInstanceIdMenuRow />
        )}
        <SidebarUserMenuSeparator />
        <SidebarUserMenuGroup>
          {items.map((item) => (
            <UserMenuItem
              key={item.name}
              item={item}
              submenuSideOffset={submenuSideOffset}
            />
          ))}
        </SidebarUserMenuGroup>
      </SidebarUserMenuContent>
    </SidebarUserMenuRoot>
  );
}
