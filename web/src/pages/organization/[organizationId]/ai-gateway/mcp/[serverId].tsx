import { type GetServerSideProps } from "next";
import { prisma } from "@langfuse/shared/src/db";

import { GatewayMcpServerDetailPage } from "@/src/features/ai-gateway/components/GatewayMcpServerDetailPage/GatewayMcpServerDetailPage";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { isGatewayMcpEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { getGatewaySetupRedirect } from "@/src/features/ai-gateway/server/gatewaySetupRedirect";
import { getServerAuthSession } from "@/src/server/auth";

export default function GatewayMcpServerDetailRoute() {
  return <GatewayMcpServerDetailPage />;
}

export const getServerSideProps: GetServerSideProps = async (ctx) => {
  const organizationId = ctx.params?.organizationId;
  if (typeof organizationId !== "string") return { props: {} };
  if (!isGatewayMcpEnabledForOrganization(organizationId)) {
    return { notFound: true };
  }

  const session = await getServerAuthSession({ req: ctx.req, res: ctx.res });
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
