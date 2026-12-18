/**
 * Hook to filter and process navigation based on user permissions and context
 * Implements memoization to prevent unnecessary recalculations
 */

import { useRouter } from "next/router";
import { createElement, useMemo } from "react";
import {
  V4MigrationNavItem,
  useV4MigrationNavItemProject,
} from "@/src/features/v4-migration/V4MigrationNavItem";
import type { Session } from "next-auth";
import { useEntitlements } from "@/src/features/entitlements/hooks";
import { useUiCustomization } from "@/src/ee/features/ui-customization/useUiCustomization";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { useForceV3Experience } from "@/src/features/v4-migration/useForceV3Experience";
import {
  ROUTES,
  RouteSection,
  RouteGroup,
  type Route,
} from "@/src/components/layouts/routes";
import type { NavigationItem } from "@/src/components/layouts/utilities/routes";
import { applyNavigationFilters } from "../utils/navigationFilters";
import type { NavigationFilterContext } from "../utils/navigationFilters.types";
import { isPathActive } from "../utils/pathClassification";
import { resolveRoutePathname } from "../utils/routePathname";
import { api } from "@/src/utils/api";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { useGatewaySetupRequiredReason } from "@/src/features/ai-gateway/hooks/useGatewaySetupRequiredReason";
import { useGatewayIngestionNavProjectId } from "@/src/features/ai-gateway/hooks/useGatewayIngestionNavProjectId";
import { useGatewayEntryHref } from "@/src/features/ai-gateway/hooks/useGatewayEntryHref";
import { getHaloSectionAccess } from "@/src/features/in-app-agent/fns/getHaloSectionAccess";

/** Organization type from user session (can be null when not in project/org context) */
type Organization =
  | NonNullable<Session["user"]>["organizations"][number]
  | null
  | undefined;

const SIDEBAR_PROJECT_LIMIT = 5;

/** Grouped navigation structure */
type GroupedNavigation = {
  ungrouped: NavigationItem[];
  grouped: Partial<Record<RouteGroup, NavigationItem[]>> | null;
  flattened: NavigationItem[];
};

/**
 * Groups navigation items by RouteGroup
 */
function groupNavigationItems(items: NavigationItem[]): GroupedNavigation {
  const ungrouped = items.filter((item) => !item.group);
  const grouped: Partial<Record<RouteGroup, NavigationItem[]>> = {};

  items.forEach((item) => {
    if (item.group) {
      if (!grouped[item.group]) {
        grouped[item.group] = [];
      }
      grouped[item.group]!.push(item);
    }
  });

  const groupedResult = Object.keys(grouped).length > 0 ? grouped : null;
  const groupedItems = groupedResult
    ? [
        ...(grouped[RouteGroup.Observability] || []),
        ...(grouped[RouteGroup.ContextManagement] || []),
        ...(grouped[RouteGroup.Evaluation] || []),
        ...(grouped[RouteGroup.AiGateway] || []),
        ...(grouped[RouteGroup.Infrastructure] || []),
      ]
    : [];

  return {
    ungrouped,
    grouped: groupedResult,
    flattened: [...ungrouped, ...groupedItems],
  };
}

/**
 * Filters and processes navigation items based on:
 * - Project/organization context
 * - User permissions (RBAC)
 * - Plan entitlements
 * - Feature flags
 * - UI customization settings
 *
 * Returns navigation split into main/secondary sections with active states
 *
 * @param session - Current user session
 * @param organization - Current organization object
 * @returns Processed navigation with main, secondary, and flattened arrays
 */
export function useFilteredNavigation(
  session: Session | null,
  organization: Organization,
) {
  const router = useRouter();
  const migrationProject = useV4MigrationNavItemProject();
  const entitlements = useEntitlements();
  const uiCustomization = useUiCustomization();
  const { isLangfuseCloud } = useLangfuseCloudRegion();
  const { data: cloudStatus } = api.cloudStatus.getStatus.useQuery(undefined, {
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    // Refresh status data every 5 minutes, keep response cached for 5 minutes.
    refetchInterval: 5 * 60 * 1000,
    staleTime: 5 * 60 * 1000,
    enabled: isLangfuseCloud,
    meta: { silentAllErrors: true },
  });
  const hasActiveCloudIncident =
    cloudStatus?.status === "degraded" || cloudStatus?.status === "downtime";

  const routerProjectId = router.query.projectId as string | undefined;
  const internalFeaturesEnabled = useInternalFeaturesEnabled();
  const forceV3Experience = useForceV3Experience(routerProjectId);
  const routerOrganizationId = router.query.organizationId as
    | string
    | undefined;
  const gatewaySetupRequiredReason =
    useGatewaySetupRequiredReason(routerOrganizationId);
  const gatewayIngestionProjectId =
    useGatewayIngestionNavProjectId(organization);
  const gatewayEntryHref = useGatewayEntryHref(organization?.id);

  // Memoize filter context to prevent unnecessary recalculations
  const filterContext = useMemo<NavigationFilterContext>(
    () => ({
      routerProjectId,
      routerOrganizationId,
      session,
      enableExperimentalFeatures:
        session?.environment?.enableExperimentalFeatures ?? false,
      entitlements,
      uiCustomization,
      isLangfuseCloud,
      hasActiveCloudIncident,
      forceV3Experience,
      internalFeaturesEnabled,
    }),
    [
      routerProjectId,
      routerOrganizationId,
      session,
      entitlements,
      uiCustomization,
      isLangfuseCloud,
      hasActiveCloudIncident,
      forceV3Experience,
      internalFeaturesEnabled,
    ],
  );

  // Memoize filtered routes
  const filteredRoutes = useMemo(() => {
    return applyNavigationFilters(ROUTES, filterContext, organization).filter(
      (route) =>
        (route.id !== "v4-migration" || migrationProject !== null) &&
        (route.id !== "gateway-ingestion-project" ||
          gatewayIngestionProjectId !== null) &&
        (route.id !== "ai-gateway" || gatewayEntryHref !== undefined),
    );
  }, [
    filterContext,
    organization,
    migrationProject,
    gatewayIngestionProjectId,
    gatewayEntryHref,
  ]);

  const haloDefaultPathname = useMemo(
    () =>
      getHaloSectionAccess({
        session,
        projectId: routerProjectId,
        hasOrganization: Boolean(organization),
        entitlements,
        internalFeaturesEnabled,
      }).defaultPathname,
    [
      entitlements,
      internalFeaturesEnabled,
      organization,
      routerProjectId,
      session,
    ],
  );

  // Map filtered routes to NavigationItems with url and isActive
  // This is O(n) - we map directly over filteredRoutes instead of re-iterating ROUTES
  return useMemo(() => {
    // Same order as the organization's projects page.
    const organizationProjectLinks = (organization?.projects ?? [])
      .filter((project) => !project.deletedAt)
      .slice(0, SIDEBAR_PROJECT_LIMIT)
      .map((project) => ({
        title: project.name,
        url: `/project/${project.id}`,
      }));

    const mapRouteToNavigationItem = (route: Route): NavigationItem => {
      const routeHref =
        route.id === "halo" && haloDefaultPathname
          ? haloDefaultPathname
          : route.href;
      const pathname = resolveRoutePathname({
        pathname: routeHref,
        legacyPathname: route.legacyPathname,
        v4Enabled: session?.user?.v4BetaEnabled === true,
        forceV3Experience,
      });
      const url =
        pathname
          .replace("[projectId]", routerProjectId ?? "")
          .replace("[organizationId]", routerOrganizationId ?? "")
          .replace(
            "[gatewayIngestionProjectId]",
            gatewayIngestionProjectId ?? "",
          ) + (route.search ?? "");

      // Recursively map nested items (already filtered by applyNavigationFilters)
      const items: NavigationItem[] | undefined = route.items
        ?.map(mapRouteToNavigationItem)
        .filter((item): item is NavigationItem => item !== null);

      return {
        ...route,
        menuNode:
          route.id === "v4-migration" && migrationProject
            ? ({ isCollapsed }) =>
                createElement(V4MigrationNavItem, {
                  project: migrationProject,
                  isCollapsed,
                })
            : route.menuNode,
        url: route.id === "ai-gateway" ? (gatewayEntryHref ?? "") : url,
        disabledReason:
          route.gatewayPage === GATEWAY_PAGE_SLUGS.models ||
          route.gatewayPage === GATEWAY_PAGE_SLUGS.mcp ||
          route.gatewayPage === GATEWAY_PAGE_SLUGS.budgets ||
          route.gatewayPage === GATEWAY_PAGE_SLUGS.guardrails ||
          route.gatewayPage === GATEWAY_PAGE_SLUGS.apiKeys
            ? gatewaySetupRequiredReason
            : undefined,
        isActive: route.isActive
          ? route.isActive(router.pathname, router.asPath)
          : isPathActive(route.href, router.pathname) ||
            Boolean(
              route.legacyPathname &&
              isPathActive(route.legacyPathname, router.pathname),
            ),
        items: items && items.length > 0 ? items : undefined,
        sidebarLinks:
          route.id === "organization-projects" &&
          organizationProjectLinks.length > 0
            ? organizationProjectLinks
            : undefined,
      };
    };

    // Map filtered routes to navigation items
    const allItems = filteredRoutes.map(mapRouteToNavigationItem);

    // Split by section and group
    const mainItems = allItems.filter(
      (item) => item.section === RouteSection.Main,
    );
    const secondaryItems = allItems.filter(
      (item) => item.section === RouteSection.Secondary,
    );

    const mainNavigation = groupNavigationItems(mainItems);
    const secondaryNavigation = groupNavigationItems(secondaryItems);

    return {
      mainNavigation,
      secondaryNavigation,
      navigation: [
        ...mainNavigation.flattened,
        ...secondaryNavigation.flattened,
      ],
    };
  }, [
    filteredRoutes,
    organization,
    migrationProject,
    routerProjectId,
    routerOrganizationId,
    router.pathname,
    router.asPath,
    session?.user?.v4BetaEnabled,
    forceV3Experience,
    gatewaySetupRequiredReason,
    gatewayIngestionProjectId,
    gatewayEntryHref,
    haloDefaultPathname,
  ]);
}
