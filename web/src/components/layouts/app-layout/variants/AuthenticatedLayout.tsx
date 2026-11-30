/**
 * Authenticated layout variant
 * Full application layout with sidebar, navigation, support drawer, and payment banner
 * Used for all main application pages when user is authenticated
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from "react";
import Head from "next/head";
import { useInternalViewMode } from "@/src/features/feature-flags/hooks/useInternalViewMode";
import { InternalViewModeDialog } from "@/src/features/feature-flags/components/InternalViewModeDialog";
import { useRouter, type NextRouter } from "next/router";
import { type UserNavigationItem } from "@/src/components/nav/UserMenuItems";
import { Toaster } from "@/src/components/ui/Toaster";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { Layer } from "@/src/components/design-system/Layer/Layer";
import { VersionUpdateBanner } from "@/src/features/version-update/VersionUpdateBanner";
import { useVersionUpdatePrompt } from "@/src/features/version-update/useVersionUpdatePrompt";
import { AppContentWithRightDrawer } from "../right-drawer/AppContentWithRightDrawer";
import { ThemeToggle } from "@/src/features/theming/ThemeToggle";
import {
  getAvailableCloudRegionOptions,
  getCloudRegionAuthUrl,
} from "@/src/features/organizations/cloudRegions";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import type { Session } from "next-auth";
import type { NavigationItem } from "@/src/components/layouts/utilities/routes";
import type { RouteGroup } from "@/src/components/layouts/routes";
import dynamic from "next/dynamic";
import { canOpenPersonalFeaturePreviews } from "@/src/features/feature-previews/canOpenPersonalFeaturePreviews";
import { ControlledFeaturePreviewModal } from "@/src/features/feature-previews/components/ControlledFeaturePreviewModal";
import { ControlledInAppAgentWindow } from "@/src/features/in-app-agent/components/ControlledInAppAgentWindow";
import type { InAppAgentWindowConversation } from "@/src/features/in-app-agent/components/InAppAgentWindow";
import {
  InAppAgentWindowShell,
  useInAppAgentWindowShellPanelControl,
} from "@/src/features/in-app-agent/components/InAppAgentWindowShell";
import {
  useInAppAiAgent,
  useIsInAppAgentLauncherVisible,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { useWatchedPromiseCallback } from "@/src/hooks/useWatchedPromiseCallback";
import { useV4UpgradeUiFlag } from "@/src/features/v4-migration/useV4UpgradeUiEnabled";
import { useUiCustomization } from "@/src/ee/features/ui-customization/useUiCustomization";
import { findCurrentInstance } from "@/src/ee/features/ui-customization/instanceLinks";
import { env } from "@/src/env.mjs";
import { useSession } from "next-auth/react";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { CustomerDataWarningBannerView } from "@/src/features/customer-data-warning/CustomerDataWarningBannerView";
import { getCustomerDataWarning } from "@/src/features/customer-data-warning/getCustomerDataWarning";
import { accountSettingsPath } from "@/src/features/settings/accountSettingsPath";
import {
  LegacyUiBanner,
  useLegacyUiBannerVisible,
} from "@/src/features/v4-migration/LegacyUiBanner";
import { PaymentBannerView } from "@/src/features/payment-banner/PaymentBannerView";
import { usePaymentBanner } from "@/src/features/payment-banner/PaymentBanner";
import { useTopBannerHeight } from "@/src/features/top-banner/useTopBannerHeight";
import { useV4MigrationTopBanner } from "@/src/features/v4-migration/hooks/useV4MigrationTopBanner";
import { V4MigrationTopBannerView } from "@/src/features/v4-migration/V4MigrationTopBannerView";
import { AppShell } from "@/src/features/app-shell/components/AppShell";
import { AppShellSidebarPanel } from "@/src/features/app-shell/components/AppShellSidebarPanel";

const CommandMenu = dynamic(
  () =>
    import("@/src/features/command-k-menu/CommandMenu").then((mod) => ({
      default: mod.CommandMenu,
    })),
  {
    ssr: false,
  },
);

const PreviewDeploymentBanner = dynamic(
  () =>
    import("@/src/features/preview-deployment-banner/PreviewDeploymentBanner").then(
      (mod) => ({
        default: mod.PreviewDeploymentBanner,
      }),
    ),
  {
    ssr: false,
  },
);

/** Grouped navigation structure returned by processNavigation */
type GroupedNavigation = {
  ungrouped: NavigationItem[];
  grouped: Partial<Record<RouteGroup, NavigationItem[]>> | null;
  flattened: NavigationItem[];
};

type AuthenticatedLayoutProps = PropsWithChildren<{
  user: NonNullable<Session["user"]>;
  navigation: {
    mainNavigation: GroupedNavigation;
    secondaryNavigation: GroupedNavigation;
    navigation: NavigationItem[];
  };
  metadata: {
    title: string;
    faviconPath: string;
    favicon256Path: string;
    appleTouchIconPath: string;
  };
  onSignOut: () => void;
}>;

/**
 * Full authenticated layout with all features:
 * - App sidebar with navigation
 * - Payment banner (conditional)
 * - Support drawer
 * - Command menu (Cmd/Ctrl+K)
 * - Toast notifications
 * - Dynamic page metadata
 */
export function AuthenticatedLayout({
  children,
  user,
  navigation,
  metadata,
  onSignOut,
}: AuthenticatedLayoutProps) {
  const { isLangfuseCloud, region: currentRegion } = useLangfuseCloudRegion();
  const [featurePreviewOpen, setFeaturePreviewOpen] = useState(false);
  const [internalViewModeOpen, setInternalViewModeOpen] = useState(false);
  const internalViewMode = useInternalViewMode();
  const router = useRouter();
  const { data: session } = useSession();
  useProjectCookie(router);
  const uiCustomization = useUiCustomization();
  // Account-level entry: use the raw flag (same as account settings tabs), not
  // project-scoped force-v3 suppression.
  const showV4Migration = useV4UpgradeUiFlag();
  const { organization: currentOrganization } = useQueryProjectOrOrganization();

  const regionMenuItems = getAvailableCloudRegionOptions(currentRegion).map(
    (region) => ({
      type: "action" as const,
      name: region.name,
      content: `${region.flag} ${region.name}`,
      onClick: () => {
        if (!region.rootUrl) return;
        window.open(
          getCloudRegionAuthUrl(region.rootUrl, user.email),
          "_blank",
          "noopener,noreferrer",
        );
      },
    }),
  );

  // Self-hosted instance switcher (EE): configured via
  // LANGFUSE_UI_INSTANCE_LINKS, delivered through the uiCustomization query.
  const instanceLinks = uiCustomization?.instanceLinks ?? null;
  const currentInstance = instanceLinks
    ? findCurrentInstance(
        instanceLinks,
        typeof window !== "undefined" ? window.location.host : undefined,
      )
    : undefined;
  const instanceMenuItems = (instanceLinks ?? []).map((link) => ({
    type: "action" as const,
    name: link.name,
    onClick: () => {
      window.open(link.url, "_blank", "noopener,noreferrer");
    },
  }));

  const hasFeaturePreviews = canOpenPersonalFeaturePreviews({
    session,
    isLangfuseCloud,
  });

  // User navigation items for sidebar dropdown
  const sidebarUser = {
    name: user.name ?? "",
    email: user.email ?? "",
    avatar: user.image ?? "",
  };
  const userMenuItems: UserNavigationItem[] = [
    ...(internalViewMode.available
      ? [
          {
            type: "action" as const,
            name: "View mode",
            handoff: "dialog" as const,
            onClick: () => setInternalViewModeOpen(true),
          },
        ]
      : []),
    {
      type: "link" as const,
      name: "Settings",
      href: accountSettingsPath(currentOrganization?.id),
    },
    ...(showV4Migration
      ? [
          {
            type: "link" as const,
            name: "V4 migration",
            href: "/v4-migration",
          },
        ]
      : []),
    {
      type: "action" as const,
      name: "Theme",
      onClick: () => {},
      content: <ThemeToggle />,
    },
    ...(hasFeaturePreviews
      ? [
          {
            type: "action" as const,
            name: "Feature preview",
            handoff: "dialog" as const,
            onClick: () => setFeaturePreviewOpen(true),
          },
        ]
      : []),
    ...(isLangfuseCloud
      ? [
          {
            type: "submenu" as const,
            name: "Regions",
            subItems: regionMenuItems,
            content: (
              <>
                Regions
                <div className="ml-2 inline-flex rounded bg-black/5 p-1 text-xs dark:bg-white/10">
                  Current: {currentRegion}
                </div>
              </>
            ),
          },
        ]
      : []),
    ...(instanceMenuItems.length > 0
      ? [
          {
            type: "submenu" as const,
            name: "Instances",
            subItems: instanceMenuItems,
            content: currentInstance ? (
              <>
                Instances
                <div className="ml-2 inline-flex rounded bg-black/5 p-1 text-xs dark:bg-white/10">
                  Current: {currentInstance.name}
                </div>
              </>
            ) : undefined,
          },
        ]
      : []),
    { type: "action" as const, name: "Sign out", onClick: onSignOut },
  ];

  const content = (
    <>
      <AppContentWithRightDrawer>{children}</AppContentWithRightDrawer>
      {/* Toasts render in the `toast` overlay layer — the last layer
            in LAYER_ORDER — so they paint above every overlay (incl. a
            non-modal peek) by DOM order alone, no z-index. Sonner's
            Toaster is position:fixed, so nesting it in the fixed
            full-screen layer container is positionally identical. */}
      <Layer name="toast">
        <Toaster visibleToasts={1} />
      </Layer>
      <CommandMenu mainNavigation={navigation.navigation} />
      {/* Assistant window host lives here (not in PageHeader with
            its launcher button) so the open window and its geometry
            survive route changes. */}
      <InAppAgentWindowHost />
    </>
  );

  return (
    <>
      <Head>
        <title>{metadata.title}</title>
        <link
          key="favicon-svg"
          rel="icon"
          type="image/svg+xml"
          href={metadata.faviconPath}
        />
        <link
          key="favicon-png"
          rel="icon"
          type="image/png"
          sizes="256x256"
          href={metadata.favicon256Path}
        />
        <link
          key="apple-touch-icon"
          rel="apple-touch-icon"
          href={metadata.appleTouchIconPath}
        />
      </Head>

      <AppFrame user={user}>
        <AppShell
          sidebar={
            <AppShellSidebarPanel
              mainNavigation={navigation.mainNavigation}
              secondaryNavigation={navigation.secondaryNavigation}
              user={sidebarUser}
              userMenuItems={userMenuItems}
              isLangfuseCloud={isLangfuseCloud}
            />
          }
        >
          {content}
        </AppShell>
      </AppFrame>
      {internalViewMode.available && (
        <InternalViewModeDialog
          open={internalViewModeOpen}
          onOpenChange={setInternalViewModeOpen}
        />
      )}
      {hasFeaturePreviews ? (
        <ControlledFeaturePreviewModal
          open={featurePreviewOpen}
          onOpenChange={setFeaturePreviewOpen}
        />
      ) : null}
    </>
  );
}

/** Full-height column: top banners, then the sidebar and the page side by side. */
function AppFrame({
  user,
  children,
}: {
  user: NonNullable<Session["user"]>;
  children: ReactNode;
}) {
  const router = useRouter();
  const { isLangfuseCloud } = useLangfuseCloudRegion();
  const versionUpdatePrompt = useVersionUpdatePrompt();
  const paymentBanner = usePaymentBanner();
  const v4MigrationTopBanner = useV4MigrationTopBanner();
  const topBannerRef = useTopBannerHeight();
  const { organization: currentOrganization, project: currentProject } =
    useQueryProjectOrOrganization();
  const routerProjectId =
    typeof router.query.projectId === "string"
      ? router.query.projectId
      : undefined;
  const showLegacyUiBanner = useLegacyUiBannerVisible(routerProjectId);
  const customerDataWarning = getCustomerDataWarning({
    email: user.email,
    isLangfuseCloud,
    projectId: routerProjectId ?? null,
    organizationId:
      typeof router.query.organizationId === "string"
        ? router.query.organizationId
        : null,
    memberships: user.organizations,
    organizationName: currentOrganization?.name ?? null,
    projectName: currentProject?.name ?? null,
  });

  return (
    <div className="flex h-dvh w-full flex-col">
      <div ref={topBannerRef} className="fixed top-0 z-51 flex w-full flex-col">
        {customerDataWarning && (
          <CustomerDataWarningBannerView {...customerDataWarning} />
        )}
        {showLegacyUiBanner && <LegacyUiBanner />}
        {paymentBanner && (
          <PaymentBannerView
            organizationName={paymentBanner.organizationName}
            billingSettingsHref={paymentBanner.billingSettingsHref}
            severity={paymentBanner.severity}
          />
        )}
        {v4MigrationTopBanner && (
          <V4MigrationTopBannerView {...v4MigrationTopBanner} />
        )}
        {env.NEXT_PUBLIC_PREVIEW_PR_URL && (
          <PreviewDeploymentBanner prUrl={env.NEXT_PUBLIC_PREVIEW_PR_URL} />
        )}
      </div>
      {versionUpdatePrompt.isVisible && (
        <VersionUpdateBanner
          onReload={versionUpdatePrompt.reload}
          onDismiss={versionUpdatePrompt.dismiss}
        />
      )}
      <div className="pt-banner-offset flex min-h-0 flex-1">{children}</div>
    </div>
  );
}

/** useProjectCookie pings the visit beacon so the project sentinel and `/` can route the user back here. */
function useProjectCookie(router: NextRouter) {
  const projectId = router.query.projectId;
  useEffect(() => {
    if (typeof projectId !== "string") return;
    fetch(`/api/project/${encodeURIComponent(projectId)}/visit`, {
      method: "POST",
    }).catch(() => {});
  }, [projectId]);
}

/**
 * Hosts the floating assistant window and its drag/resize geometry. Rendered
 * from this layout so the open window survives route changes.
 */
function InAppAgentWindowHost() {
  const isInAppAgentLauncherVisible = useIsInAppAgentLauncherVisible();

  return (
    <div className="contents">
      {isInAppAgentLauncherVisible ? <InAppAgentWindowHostMounted /> : null}
    </div>
  );
}

function InAppAgentWindowHostMounted() {
  const { deleteConversation, open, setOpen, isExpanded, setIsExpanded } =
    useInAppAiAgent();
  const [deleteConversationWithLoading, isDeletingConversation] =
    useWatchedPromiseCallback(deleteConversation, [deleteConversation]);
  const panelRef = useRef<HTMLDivElement>(null);
  const previousPanelRectRef = useRef<DOMRect | null>(null);

  const floatingPanelHandle = useInAppAgentWindowShellPanelControl();

  useLayoutEffect(() => {
    const previousRect = previousPanelRectRef.current;
    const panel = panelRef.current;

    previousPanelRectRef.current = null;

    if (!previousRect || !panel) {
      return;
    }

    const nextRect = panel.getBoundingClientRect();

    panel.animate(
      [
        {
          transform: `translate(${previousRect.left - nextRect.left}px, ${previousRect.top - nextRect.top}px) scale(${nextRect.width > 0 ? previousRect.width / nextRect.width : 1}, ${nextRect.height > 0 ? previousRect.height / nextRect.height : 1})`,
        },
        { transform: "translate(0, 0) scale(1, 1)" },
      ],
      {
        duration: 180,
        easing: "cubic-bezier(0.2, 0, 0, 1)",
      },
    );
  }, [isExpanded]);

  const handleExpandedChange = (nextIsExpanded: boolean) => {
    previousPanelRectRef.current =
      panelRef.current?.getBoundingClientRect() ?? null;
    setIsExpanded(nextIsExpanded);
  };

  useLayoutEffect(() => {
    if (!open) {
      floatingPanelHandle.clearGeometry();
      return;
    }

    if (isExpanded || floatingPanelHandle.geometry) {
      return;
    }

    floatingPanelHandle.initializeGeometry();
  }, [floatingPanelHandle, isExpanded, open]);

  return (
    <ConfirmationDialogController<InAppAgentWindowConversation>
      title="Delete conversation"
      text="This removes the conversation from your recent conversations. This action cannot be undone."
      confirmLabel="Delete conversation"
      variant="destructive"
      loading={isDeletingConversation}
      onConfirm={(conversation) =>
        deleteConversationWithLoading(conversation.id)
      }
    >
      {(deleteConversationDialog) => (
        <Layer name="agent">
          <InAppAgentWindowShell
            floatingPanelHandle={floatingPanelHandle}
            isExpanded={isExpanded}
            onClose={() => {
              setOpen(false);
            }}
            onExpandedChange={handleExpandedChange}
            open={open}
            panelRef={panelRef}
          >
            {({ isHeaderDragHandleEnabled }) => (
              <ControlledInAppAgentWindow
                isHeaderDragHandleEnabled={isHeaderDragHandleEnabled}
                isExpanded={isExpanded}
                onDeleteConversation={(conversation) => {
                  deleteConversationDialog.openDialog(conversation);
                }}
                onExpandedChange={handleExpandedChange}
                onClose={() => {
                  setOpen(false);
                }}
              />
            )}
          </InAppAgentWindowShell>
        </Layer>
      )}
    </ConfirmationDialogController>
  );
}

export const __test = {
  InAppAgentWindowHost,
};
