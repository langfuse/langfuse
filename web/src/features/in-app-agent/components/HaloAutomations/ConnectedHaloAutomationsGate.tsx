"use client";

import { useMemo, type ReactNode } from "react";
import { useSession } from "next-auth/react";

import Page from "@/src/components/layouts/Page";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useEntitlements } from "@/src/features/entitlements/hooks";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { getHaloSectionAccess } from "../../fns/getHaloSectionAccess";

export type HaloAutomationsShellContext = {
  projectId: string;
  overviewHref: string;
  haloBreadcrumbHref: string;
};

export function ConnectedHaloAutomationsGate({
  fallbackTitle,
  nestedBreadcrumbName,
  children,
}: {
  fallbackTitle: string;
  nestedBreadcrumbName?: string;
  children: (context: HaloAutomationsShellContext) => ReactNode;
}) {
  const { data: session, status } = useSession();
  const { project, organization } = useQueryProjectOrOrganization();
  const entitlements = useEntitlements();
  const internalFeaturesEnabled = useInternalFeaturesEnabled();

  const projectId = project?.id;

  const access = useMemo(
    () =>
      getHaloSectionAccess({
        session,
        projectId,
        hasOrganization: Boolean(organization),
        entitlements,
        internalFeaturesEnabled,
      }),
    [entitlements, internalFeaturesEnabled, organization, projectId, session],
  );

  if (status === "loading" || !projectId) {
    return <RouteParamsPendingFallback />;
  }

  const encodedProjectId = encodeURIComponent(projectId);
  const haloBreadcrumbHref = (
    access.defaultPathname ?? "/project/[projectId]/halo"
  ).replace("[projectId]", encodedProjectId);
  const overviewHref = `/project/${encodedProjectId}/halo/automations`;
  const breadcrumb = nestedBreadcrumbName
    ? [
        { name: "Halo", href: haloBreadcrumbHref },
        { name: "Automations", href: overviewHref },
        { name: nestedBreadcrumbName },
      ]
    : [{ name: "Halo", href: haloBreadcrumbHref }, { name: "Automations" }];

  if (!access.canViewAutomations) {
    return (
      <Page headerProps={{ title: fallbackTitle, breadcrumb }}>
        <div className="text-muted-foreground p-6 text-sm">
          Halo automations are unavailable for this project.
        </div>
      </Page>
    );
  }

  return <>{children({ projectId, overviewHref, haloBreadcrumbHref })}</>;
}
