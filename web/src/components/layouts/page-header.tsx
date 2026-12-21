/* eslint-disable @repo/no-style-props, @repo/component-file-structure */
import { type LangfuseItemType } from "@/src/components/design-system/LangfuseEntityTypeIcon/LangfuseEntityTypeIcon.pure";
import { EntityTitle } from "@/src/components/EntityTitle";
import {
  EntityTitleTabs,
  type EntityTitleTabsProps,
} from "@/src/components/EntityTitleTabs";
import BreadcrumbComponent from "@/src/components/layouts/breadcrumb";
import { PageHeaderControlsSlotTarget } from "@/src/components/layouts/page-header-controls-slot";
import { createPortal } from "react-dom";
import { InAppAiAgentButton } from "@/src/components/nav/InAppAiAgentButton";
import { TopbarBrand } from "@/src/components/nav/TopbarBrand";
import { useAppNavigation } from "@/src/components/nav/AppNavigationProvider";
import { AppSwitcher } from "@/src/features/app-switcher/components/AppSwitcher";
import { useIsAppSwitcherEnabled } from "@/src/features/app-switcher/useIsAppSwitcherEnabled";
import { useIsInAppAgentLauncherVisible } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { useHaloSectionShell } from "@/src/features/in-app-agent/components/HaloWorkspace/HaloSectionShellContext";
import {
  PageTabs,
  type PageTabsProps,
} from "@/src/components/layouts/PageTabs";
import { cn } from "@/src/utils/tailwind";
import { readingColumnClassName } from "./reading-column";
import { type ComponentProps, type ReactNode } from "react";
import {
  APP_SHELL_CHROME_ROW_CLASS,
  APP_SHELL_CHROME_ROW_TEST_ID,
} from "@/src/components/layouts/app-shell-chrome";

const containerLayoutClassName =
  "lg:mx-auto lg:w-full lg:max-w-screen-lg lg:px-8 xl:max-w-screen-xl 2xl:max-w-[1400px]";

export type PageHeaderProps = {
  title: string;
  /** Desktop only: the title renames in place. `title` is the saved name. */
  rename?: ComponentProps<typeof EntityTitle>["rename"];
  breadcrumb?: { name: string; href?: string }[];
  actionButtonsLeft?: React.ReactNode; // Right-side actions (buttons, etc.)
  actionButtonsRight?: React.ReactNode; // Right-side actions (buttons, etc.)
  actionButtonsRightClassName?: string;
  /** Mobile-only primary action rendered directly beside the page title. Use
   * this when collapsing the action would add an unnecessary overflow menu. */
  mobileActionButtons?: ReactNode;
  /** Mobile-only: the same actions rendered as full-width labeled menu rows
   * (icon + label), for the compact header's `⋯` overflow. Pages pass a
   * `layout="menu"` variant of their actions here (mirrors the table peek's
   * `actionsMenu`). When omitted, the mobile header falls back to folding the
   * inline `actionButtonsRight`/`actionButtonsLeft` nodes as-is. Desktop
   * `PageHeader` ignores this. The render callback can hand off focus through the stable menu trigger
   * before opening another panel, without delayed trigger focus restoration. */
  actionButtonsMenu?:
    | ReactNode
    | ((control: {
        closeMenu: (options?: { handoffFocus?: boolean }) => void;
      }) => ReactNode);
  help?: { description: React.ReactNode; href?: string; className?: string };
  titleTooltip?: string;
  itemType?: LangfuseItemType;
  /** Replaces the entity icon immediately before the title. */
  titleTabs?: EntityTitleTabsProps;
  titleLayout?: "full" | "reading";
  container?: boolean;
  tabsProps?: PageTabsProps;
  className?: string;
  /** Bottom border and bottom padding; pages whose own strip follows the
   * header directly turn both off so title and strip read as one block.
   * Page tabs draw their own divider, so the border is skipped when they render. */
  divider?: boolean;
  showSidebarTrigger?: boolean;
  leadingControl?: ReactNode;
  titleBadges?: ReactNode;
  breadcrumbBadges?: ReactNode;
  /** hideTitleRow drops the title and actions row, keeping the breadcrumb bar. */
  hideTitleRow?: boolean;
};

const PageHeader = ({
  title,
  rename,
  itemType,
  titleTabs,
  actionButtonsLeft,
  actionButtonsRight,
  actionButtonsRightClassName,
  breadcrumb,
  help,
  titleTooltip,
  titleLayout = "full",
  tabsProps,
  container = false,
  className,
  divider = true,
  showSidebarTrigger = true,
  leadingControl,
  titleBadges,
  breadcrumbBadges,
  hideTitleRow = false,
}: PageHeaderProps) => {
  const appNavigation = useAppNavigation();
  const haloSectionShell = useHaloSectionShell();
  const isInAppAgentLauncherVisible = useIsInAppAgentLauncherVisible();
  const isAppSwitcherEnabled = useIsAppSwitcherEnabled();
  // The sidebar control + brand mark only make sense where a real sidebar
  // exists to toggle/mirror. On the sidebar-less MinimalLayout (public/shared
  // trace and session views) show the page's own leadingControl instead — no
  // hamburger opening an empty sheet, no orphaned brand mark.
  const SidebarControl =
    showSidebarTrigger && appNavigation ? appNavigation.SidebarControl : null;

  const topChromeRow = (
    <div
      data-testid={APP_SHELL_CHROME_ROW_TEST_ID}
      className={APP_SHELL_CHROME_ROW_CLASS}
    >
      <div
        className={cn(
          // Each flex line is 43px plus the shared 1px border. A single
          // line therefore stays aligned with the sidebar's 44px row,
          // while wrapped controls form a second full-height row instead
          // of looking squeezed between the header edges.
          "flex h-full w-full flex-wrap items-center justify-between gap-x-3 gap-y-px pr-4 pl-3 leading-none",
          container && containerLayoutClassName,
        )}
      >
        <div className="flex min-h-[43px] min-w-0 flex-wrap items-center gap-2">
          {SidebarControl ? (
            <>
              {isAppSwitcherEnabled && <AppSwitcher />}
              <div className="relative z-10 flex items-center">
                <SidebarControl />
              </div>
              {/* Brand the app in the top bar while the sidebar (which
                  owns the logo) is off-canvas below `md`. Hidden on
                  desktop where the sidebar logo is visible. */}
              <TopbarBrand className="md:hidden" />
            </>
          ) : (
            leadingControl && (
              <div className="flex items-center">{leadingControl}</div>
            )
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <BreadcrumbComponent items={breadcrumb} />
            {breadcrumbBadges}
          </div>
        </div>
        {/* Slot for page-level controls (time range, auto-refresh)
            hoisted from a list table via PageHeaderControlsPortal.
            Empty on pages that don't use it. */}
        <div className="flex min-h-[43px] flex-wrap items-center gap-2">
          <PageHeaderControlsSlotTarget />
          {isInAppAgentLauncherVisible && <InAppAiAgentButton />}
        </div>
      </div>
    </div>
  );

  const isInHaloSectionShell = haloSectionShell !== null;
  const topBarSlot = haloSectionShell?.topBarSlot ?? null;

  return (
    <>
      {topBarSlot ? createPortal(topChromeRow, topBarSlot) : null}
      <div
        className={cn([
          isInHaloSectionShell ? "top-0" : "top-banner-offset",
          "bg-background sticky z-30 w-full",
          divider && !tabsProps && !hideTitleRow && "border-b",
          isInHaloSectionShell && hideTitleRow && "hidden",
          className,
        ])}
        id="page-header"
      >
        <div className="flex flex-col justify-center">
          {/* Top Row — same min-h-11 + border-b box as the sidebar logo strip
              so the sidebar `border-r` T-junction is a single pixel. The
              divider stays on this full-width box; container max-width only
              caps the inner content so settings pages don't leave a gap. */}
          {isInHaloSectionShell ? null : topChromeRow}

          {/* Bottom Row */}
          <div className={cn(hideTitleRow && "hidden")}>
            <div
              className={cn(
                "flex w-full flex-wrap items-center justify-between gap-1 px-4 md:flex-nowrap",
                divider ? "min-h-11 py-1" : "min-h-0 pt-3 pb-0",
                titleLayout === "reading"
                  ? readingColumnClassName
                  : container && containerLayoutClassName,
              )}
            >
              {/* Left side content */}
              <div className="flex min-w-0 grow flex-wrap items-center md:grow-0">
                <div className="mr-2 flex min-w-0 items-center gap-2">
                  {titleTabs && (
                    <div className="shrink-0">
                      <EntityTitleTabs {...titleTabs} />
                    </div>
                  )}
                  <div className="max-w-md min-w-0 md:max-w-none">
                    <EntityTitle
                      as="h2"
                      type={titleTabs ? undefined : itemType}
                      title={title}
                      rename={rename}
                      tooltip={titleTooltip}
                      help={help}
                      data-testid="page-header-title"
                    />
                  </div>
                  {titleBadges && (
                    <div className="ml-1 flex items-center gap-1">
                      {titleBadges}
                    </div>
                  )}
                </div>
                {actionButtonsLeft && (
                  <div className="flex flex-wrap items-center gap-1 self-center">
                    {actionButtonsLeft}
                  </div>
                )}
              </div>

              {/* Right side content. Pages can override the default alignment
                when wrapped actions should retain a shared right edge. */}
              <div
                className={cn(
                  "flex flex-wrap items-center gap-1",
                  actionButtonsRightClassName,
                )}
              >
                {actionButtonsRight}
              </div>
            </div>

            {tabsProps && <PageTabs {...tabsProps} />}
          </div>
        </div>
      </div>
    </>
  );
};

export default PageHeader;
