import * as z from "zod";

import { secretKeyPrefix } from "@langfuse/shared";
import { createShaHash } from "@langfuse/shared/src/server";

import { env } from "@/src/env.mjs";
import { excludeGatewayApiKeys } from "@/src/features/ai-gateway/server/apiKey/excludeGatewayApiKeys";
import { accessApiKeysWhere } from "@/src/features/apiKeys/server/fns/accessApiKeysWhere";
import { type ServerContext } from "@/src/features/context/server";

/** FindApiKeyBySecretSchema is an org and a pasted secret key */
export const FindApiKeyBySecretSchema = z.object({
  orgId: z.string(),
  secretKey: z.string().startsWith(secretKeyPrefix).max(256),
});

/** findApiKeyBySecret returns the public key of the listed key whose fast hash is the secret's, or null */
export async function findApiKeyBySecret({
  ctx,
  input,
}: {
  ctx: ServerContext;
  input: FindApiKeyBySecretInput;
}): Promise<{ publicKey: string } | null> {
  const accessWhere = await accessApiKeysWhere(ctx, {
    orgId: input.orgId,
    scopes: ["ORGANIZATION", "PROJECT", "USER"],
  });
  if (!accessWhere) return null;
  return ctx.prisma.apiKey.findFirst({
    where: {
      ...accessWhere,
      ...excludeGatewayApiKeys,
      isInAppAgentKey: false,
      fastHashedSecretKey: createShaHash(input.secretKey, env.SALT),
    },
    select: { publicKey: true },
  });
}

/** FindApiKeyBySecretInput is a parsed FindApiKeyBySecretSchema input */
export type FindApiKeyBySecretInput = z.infer<typeof FindApiKeyBySecretSchema>;
