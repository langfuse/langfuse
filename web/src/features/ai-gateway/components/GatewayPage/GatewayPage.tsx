import { useSession } from "next-auth/react";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";

import { ErrorPage } from "@/src/components/ErrorPage";
import Page from "@/src/components/layouts/Page";
import {
  GATEWAY_PAGE_SLUGS,
  type GatewayPageSlug,
} from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { useGatewayPages } from "@/src/features/ai-gateway/hooks/useGatewayPages";
import { signOutCleanly } from "@/src/features/auth/lib/signOut";
import { useQueryOrganization } from "@/src/features/organizations/hooks";
import { cn } from "@/src/utils/tailwind";

const GATEWAY_TITLE = "AI Gateway";

export type GatewayPageProps = {
  /** Overrides `router.query.page` for static sub-page routes such as `/ai-gateway/mcp`. */
  slug?: GatewayPageSlug;
};

/** An AI Gateway sub-page; the sidebar lists the sub-pages. */
export function GatewayPage({ slug }: GatewayPageProps = {}) {
  const router = useRouter();
  const session = useSession();
  const organization = useQueryOrganization();
  const pages = useGatewayPages();
  const [isSwitchingAccount, setIsSwitchingAccount] = useState(false);

  const requestedSlug =
    slug ??
    (typeof router.query.page === "string"
      ? router.query.page
      : GATEWAY_PAGE_SLUGS.overview);

  const visiblePages = pages.filter((page) => page.show);
  const page =
    visiblePages.find((visiblePage) => visiblePage.slug === requestedSlug) ??
    visiblePages[0];

  const redirectPath = organization
    ? redirectPathFor(organization.id, requestedSlug, page?.slug)
    : undefined;
  useEffect(() => {
    if (redirectPath) router.replace(redirectPath);
  }, [redirectPath, router]);

  const handleSwitchAccount = () => {
    setIsSwitchingAccount(true);
    signOutCleanly({ targetPath: router.asPath }).catch(() => {
      setIsSwitchingAccount(false);
    });
  };

  if (session.status === "authenticated" && router.isReady && !organization) {
    return (
      <ErrorPage
        title="Organization not found"
        message="This organization does not exist or you do not have access to it."
        additionalButtons={[
          {
            label: "Switch account",
            variant: "primary",
            isLoading: isSwitchingAccount,
            onClick: handleSwitchAccount,
          },
          {
            label: "Go to home",
            variant: "secondary",
            href: "/",
          },
        ]}
      />
    );
  }

  if (!organization || !page || redirectPath) {
    return (
      <Page withPadding headerProps={{ title: GATEWAY_TITLE }}>
        <div className="flex h-3/4 min-h-36 w-full items-center justify-center rounded-md">
          <div className="bg-skeleton h-full w-full rounded-md" />
        </div>
      </Page>
    );
  }

  return (
    <Page
      withPadding={!page.fullBleed && !page.scrollable}
      headerProps={{
        title: page.title,
        tabsProps: page.tabsProps,
        hideTitleRow: page.hideTitle,
        actionButtonsLeft: page.actionsLeft,
        actionButtonsRight: page.actions,
        mobileActionButtons: page.mobileActions,
        help: page.help,
      }}
    >
      {page.scrollable ? (
        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto",
            !page.fullBleed && "p-3",
          )}
        >
          {page.content}
        </div>
      ) : (
        page.content
      )}
    </Page>
  );
}

/**
 * Keeps the URL and the active sidebar item on the page that is shown. Switching
 * to an organization without a gateway keeps the path, so that goes to its projects.
 */
function redirectPathFor(
  organizationId: string,
  requestedSlug: string,
  shownSlug: GatewayPageSlug | undefined,
): string | undefined {
  if (!shownSlug) return `/organization/${encodeURIComponent(organizationId)}`;
  if (shownSlug !== requestedSlug)
    return buildGatewayPagePath(organizationId, shownSlug);
  return undefined;
}
