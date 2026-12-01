import { prisma } from "@langfuse/shared/src/db";

import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { withGatewaySpendLimitUsageSignatureVerification } from "@/src/features/ai-gateway/server/auth/gatewayRequestSignatureVerifier";
import { GatewaySpendLimitService } from "@/src/features/ai-gateway/server/spendLimits/gatewaySpendLimitService";

const authenticator = new GatewayApiKeyAuthenticator(prisma);
const spendLimits = new GatewaySpendLimitService(prisma);

export default withGatewaySpendLimitUsageSignatureVerification(
  async ({
    res,
    fastHashedSecretKey,
    apiFormat,
    limitId,
    countingStartedAt,
  }) => {
    const context = await authenticator.authenticateKey({
      fastHashedSecretKey,
      apiFormat,
    });
    const spentUsd = await spendLimits.getRecordedTotalSpend({
      context,
      limitId,
      countingStartedAt,
    });
    return res.status(200).json({ spentUsd });
  },
);

export const config = {
  api: {
    bodyParser: false,
  },
};
