import { type Prisma, type PrismaClient } from "@prisma/client";

/** afterCommitHooks holds the hooks of each transaction withTransaction opened */
const afterCommitHooks = new WeakMap<
  Prisma.TransactionClient,
  AfterCommitHook[]
>();

/** withTransaction opens a transaction when the client is not in one, and joins the client's transaction otherwise */
export async function withTransaction<T>(
  client: PrismaClient | Prisma.TransactionClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: TransactionOptions,
): Promise<T> {
  if ("$transaction" in client) return newTransaction(client, fn, options);
  return fn(client);
}

/** afterCommit runs the hook once the transaction withTransaction opened for tx commits */
export function afterCommit(
  tx: Prisma.TransactionClient,
  hook: AfterCommitHook,
): void {
  const hooks = afterCommitHooks.get(tx);
  if (!hooks) {
    throw new Error(
      "afterCommit requires a transaction opened by withTransaction",
    );
  }
  hooks.push(hook);
}

/** newTransaction runs fn in a new transaction, then its after-commit hooks in order once it commits */
async function newTransaction<T>(
  client: PrismaClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: TransactionOptions,
): Promise<T> {
  const hooks: AfterCommitHook[] = [];
  const result = await client.$transaction((tx) => {
    afterCommitHooks.set(tx, hooks);
    return fn(tx);
  }, options);
  for (const hook of hooks) await hook();
  return result;
}

/** AfterCommitHook is work that must only happen once a transaction commits */
type AfterCommitHook = () => Promise<void>;

/** TransactionOptions are the options of the transaction withTransaction opens; ignored when joining */
export type TransactionOptions = {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
};
