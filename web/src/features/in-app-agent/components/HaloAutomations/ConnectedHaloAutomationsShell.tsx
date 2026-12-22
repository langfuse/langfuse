"use client";

import { type ReactNode } from "react";
import { ConnectedHaloAutomationsGate } from "./ConnectedHaloAutomationsGate";
import { HaloAutomationsPage } from "./HaloAutomationsPage";

export function ConnectedHaloAutomationsShell({
  title,
  nestedBreadcrumbName,
  showBackToOverview = false,
  titleBadges,
  actionButtonsRight,
  layout = "scrollable",
  children,
}: {
  title: string;
  nestedBreadcrumbName?: string;
  showBackToOverview?: boolean;
  titleBadges?: ReactNode;
  actionButtonsRight?: ReactNode;
  layout?: "scrollable" | "fixed";
  children: (context: { projectId: string; overviewHref: string }) => ReactNode;
}) {
  return (
    <ConnectedHaloAutomationsGate
      fallbackTitle={title}
      nestedBreadcrumbName={nestedBreadcrumbName}
    >
      {({ projectId, overviewHref, haloBreadcrumbHref }) => (
        <HaloAutomationsPage
          title={title}
          haloBreadcrumbHref={haloBreadcrumbHref}
          overviewHref={overviewHref}
          nestedBreadcrumbName={nestedBreadcrumbName}
          showBackToOverview={showBackToOverview}
          titleBadges={titleBadges}
          actionButtonsRight={actionButtonsRight}
          layout={layout}
        >
          {children({ projectId, overviewHref })}
        </HaloAutomationsPage>
      )}
    </ConnectedHaloAutomationsGate>
  );
}
