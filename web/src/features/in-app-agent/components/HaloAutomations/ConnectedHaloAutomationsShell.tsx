"use client";

import { useMemo, type ReactNode } from "react";
import { useSession } from "next-auth/react";

import Page from "@/src/components/layouts/Page";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useEntitlements } from "@/src/features/entitlements/hooks";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { getHaloSectionAccess } from "../../fns/getHaloSectionAccess";

export function ConnectedHaloAutomationsShell({
  title,
  nestedBreadcrumbName,
  layout = "scrollable",
  children,
}: {
  title: string;
  nestedBreadcrumbName?: string;
  layout?: "scrollable" | "fixed";
  children: (context: { projectId: string; overviewHref: string }) => ReactNode;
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
      <Page headerProps={{ title, breadcrumb }}>
        <div className="text-muted-foreground p-6 text-sm">
          Halo automations are unavailable for this project.
        </div>
      </Page>
    );
  }

  return (
    <Page
      scrollable={layout === "scrollable"}
      withPadding={layout === "scrollable"}
      headerProps={{
        title,
        titleBadges: <FeatureReleaseStatus status="internal" />,
        breadcrumb,
      }}
    >
      {children({ projectId, overviewHref })}
    </Page>
  );
}
