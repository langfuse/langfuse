import {
  prisma,
  type Prisma,
  type PrismaClient,
} from "@langfuse/shared/src/db";

import { type PrismaContext } from "@/src/features/context/prisma";

/** withPrisma returns ctx with its writes routed through client, the default client when unset */
export function withPrisma<C extends object>(
  ctx: C,
  client: PrismaClient | Prisma.TransactionClient = prisma,
): C & PrismaContext {
  return { ...ctx, prisma: client };
}
