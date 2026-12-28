import { type Prisma } from "@langfuse/shared/src/db";
import {
  type TransactionOptions,
  withTransaction as withClientTransaction,
} from "@langfuse/shared/src/server";

import { type PrismaContext } from "@/src/features/context/prisma";
import { withPrisma } from "@/src/features/context/withPrisma";

/** withTransaction runs fn with ctx routed through a transaction, joining ctx's transaction when it is in one */
export function withTransaction<C extends PrismaContext, Result>(
  ctx: C,
  fn: (ctx: C, tx: Prisma.TransactionClient) => Promise<Result>,
  options?: TransactionOptions,
): Promise<Result> {
  return withClientTransaction(
    ctx.prisma,
    (tx) => fn(withPrisma(ctx, tx), tx),
    options,
  );
}
