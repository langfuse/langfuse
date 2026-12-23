DO $$ BEGIN
  CREATE TYPE "EncryptionKeyStatus" AS ENUM ('ACTIVE', 'DECRYPT_ONLY');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "encryption_keys" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL,
    "wrapped_key" BYTEA NOT NULL,
    "provider" TEXT NOT NULL,
    "kek_ref" TEXT NOT NULL,
    "status" "EncryptionKeyStatus" NOT NULL DEFAULT 'ACTIVE',

    CONSTRAINT "encryption_keys_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "encryption_keys_version_check" CHECK ("version" > 0)
);

-- The keyring creates the first key with INSERT ... ON CONFLICT DO NOTHING,
-- so concurrent pods agree on one key per version.
CREATE UNIQUE INDEX IF NOT EXISTS "encryption_keys_version_key" ON "encryption_keys"("version");
