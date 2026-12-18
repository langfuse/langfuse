import { type GetServerSideProps } from "next";
import { prisma } from "@langfuse/shared/src/db";

import { GatewayMcpVirtualServerCreatePage } from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerCreatePage/GatewayMcpVirtualServerCreatePage";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { isGatewayMcpEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { getGatewaySetupRedirect } from "@/src/features/ai-gateway/server/gatewaySetupRedirect";
import { hasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { getServerAuthSession } from "@/src/server/auth";

export default function GatewayMcpVirtualServerNewRoute() {
  return <GatewayMcpVirtualServerCreatePage />;
}

export const getServerSideProps: GetServerSideProps = async (ctx) => {
  const organizationId = ctx.params?.organizationId;
  if (typeof organizationId !== "string") return { props: {} };
  if (!isGatewayMcpEnabledForOrganization(organizationId)) {
    return { notFound: true };
  }

  const session = await getServerAuthSession({ req: ctx.req, res: ctx.res });
  if (
    session &&
    !hasOrganizationAccess({
      session,
      organizationId,
      scope: "gateway:manage",
    })
  ) {
    return {
      redirect: {
        destination: buildGatewayPagePath(
          organizationId,
          GATEWAY_PAGE_SLUGS.mcp,
        ),
        permanent: false,
      },
    };
  }

  const destination = await getGatewaySetupRedirect({
    prisma,
    session,
    organizationId,
    slug: GATEWAY_PAGE_SLUGS.mcp,
  });
  return destination
    ? { redirect: { destination, permanent: false } }
    : { props: {} };
};
