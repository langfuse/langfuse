import { type Prisma, type PrismaClient } from "@langfuse/shared/src/db";

/** PrismaContext is the client or transaction a context's writes go through */
export type PrismaContext = {
  prisma: PrismaClient | Prisma.TransactionClient;
};
