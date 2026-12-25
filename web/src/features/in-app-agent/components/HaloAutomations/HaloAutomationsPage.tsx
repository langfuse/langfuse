"use client";

import { ArrowLeft } from "@langfuse/icons";
import { useRouter } from "next/router";
import { type ReactNode } from "react";
import Page from "@/src/components/layouts/Page";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";

export function HaloAutomationsPage({
  title,
  haloBreadcrumbHref,
  overviewHref,
  nestedBreadcrumbName,
  showBackToOverview = false,
  titleBadges,
  actionButtonsRight,
  layout = "scrollable",
  children,
}: {
  title: string;
  haloBreadcrumbHref: string;
  overviewHref: string;
  nestedBreadcrumbName?: string;
  showBackToOverview?: boolean;
  titleBadges?: ReactNode;
  actionButtonsRight?: ReactNode;
  layout?: "scrollable" | "fixed";
  children: ReactNode;
}) {
  const router = useRouter();
  const breadcrumb = nestedBreadcrumbName
    ? [
        { name: "Halo", href: haloBreadcrumbHref },
        { name: "Automations", href: overviewHref },
        { name: nestedBreadcrumbName },
      ]
    : [{ name: "Halo", href: haloBreadcrumbHref }, { name: "Automations" }];

  return (
    <Page
      scrollable={layout === "scrollable"}
      withPadding={layout === "scrollable"}
      headerProps={{
        title,
        titleLeading: showBackToOverview ? (
          <IconButton
            icon={ArrowLeft}
            label="Back to automations"
            variant="ghost"
            size="sm"
            onClick={() => {
              router.push(overviewHref);
            }}
          />
        ) : undefined,
        titleBadges:
          titleBadges === undefined ? (
            <FeatureReleaseStatus status="internal" />
          ) : (
            titleBadges
          ),
        actionButtonsRight,
        breadcrumb,
      }}
    >
      {children}
    </Page>
  );
}
