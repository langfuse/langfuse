import { type PrismaClient } from "@prisma/client";
import { type KeyScope } from "./providers/types";

export type StoredEncryptionKey = {
  version: number;
  wrappedKey: Uint8Array;
  provider: string;
  kekRef: string;
};

/** Persistence for wrapped data keys. Postgres in production. */
export interface EncryptionKeyStore {
  /** The newest active key of a scope, used for new writes. */
  findActive(scope: KeyScope): Promise<StoredEncryptionKey | null>;
  /** Any key of a scope, active or decrypt-only, used for reads. */
  findVersion(
    scope: KeyScope,
    version: number,
  ): Promise<StoredEncryptionKey | null>;
  /** The highest version of a scope whatever its status, or null. */
  findLatestVersion(scope: KeyScope): Promise<number | null>;
  /** Inserts the key unless the scope already has that version. */
  insertIfAbsent(scope: KeyScope, key: StoredEncryptionKey): Promise<void>;
}

export function createPrismaEncryptionKeyStore(
  prisma: Pick<PrismaClient, "encryptionKey">,
): EncryptionKeyStore {
  const scopeWhere = (scope: KeyScope) =>
    scope.type === "instance"
      ? { scope: "INSTANCE" as const, projectId: null }
      : { scope: "PROJECT" as const, projectId: scope.projectId };
  const select = {
    version: true,
    wrappedKey: true,
    provider: true,
    kekRef: true,
  } as const;

  return {
    findActive: (scope) =>
      prisma.encryptionKey.findFirst({
        where: { ...scopeWhere(scope), status: "ACTIVE" },
        orderBy: { version: "desc" },
        select,
      }),

    findVersion: (scope, version) =>
      prisma.encryptionKey.findFirst({
        where: { ...scopeWhere(scope), version },
        select,
      }),

    async findLatestVersion(scope) {
      const { _max } = await prisma.encryptionKey.aggregate({
        where: scopeWhere(scope),
        _max: { version: true },
      });
      return _max.version;
    },

    async insertIfAbsent(scope, key) {
      // ON CONFLICT DO NOTHING against the partial unique indexes, so
      // concurrent pods creating a scope's first key keep only one.
      await prisma.encryptionKey.createMany({
        data: [
          {
            ...scopeWhere(scope),
            version: key.version,
            wrappedKey: Buffer.from(key.wrappedKey),
            provider: key.provider,
            kekRef: key.kekRef,
            status: "ACTIVE",
          },
        ],
        skipDuplicates: true,
      });
    },
  };
}
