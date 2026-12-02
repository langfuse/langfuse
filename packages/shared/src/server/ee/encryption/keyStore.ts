import { type PrismaClient } from "@prisma/client";

export type StoredEncryptionKey = {
  version: number;
  wrappedKey: Uint8Array;
  provider: string;
  kekRef: string;
};

/** Persistence for wrapped data keys. Postgres in production. */
export interface EncryptionKeyStore {
  /** The newest active key, used for new writes. */
  findActive(): Promise<StoredEncryptionKey | null>;
  /** Any key, active or decrypt-only, used for reads. */
  findVersion(version: number): Promise<StoredEncryptionKey | null>;
  /** The highest version whatever its status, or null. */
  findLatestVersion(): Promise<number | null>;
  /** Inserts the key unless that version already exists. */
  insertIfAbsent(key: StoredEncryptionKey): Promise<void>;
}

export function createPrismaEncryptionKeyStore(
  prisma: Pick<PrismaClient, "encryptionKey">,
): EncryptionKeyStore {
  const select = {
    version: true,
    wrappedKey: true,
    provider: true,
    kekRef: true,
  } as const;

  return {
    findActive: () =>
      prisma.encryptionKey.findFirst({
        where: { status: "ACTIVE" },
        orderBy: { version: "desc" },
        select,
      }),

    findVersion: (version) =>
      prisma.encryptionKey.findUnique({ where: { version }, select }),

    async findLatestVersion() {
      const { _max } = await prisma.encryptionKey.aggregate({
        _max: { version: true },
      });
      return _max.version;
    },

    async insertIfAbsent(key) {
      // ON CONFLICT DO NOTHING against the unique version index, so
      // concurrent pods creating the first key keep only one.
      await prisma.encryptionKey.createMany({
        data: [
          {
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
