DO $$ BEGIN
  CREATE TYPE "EncryptionKeyScope" AS ENUM ('INSTANCE', 'PROJECT');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "EncryptionKeyStatus" AS ENUM ('ACTIVE', 'DECRYPT_ONLY');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "encryption_keys" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "scope" "EncryptionKeyScope" NOT NULL,
    "project_id" TEXT,
    "version" INTEGER NOT NULL,
    "wrapped_key" BYTEA NOT NULL,
    "provider" TEXT NOT NULL,
    "kek_ref" TEXT NOT NULL,
    "status" "EncryptionKeyStatus" NOT NULL DEFAULT 'ACTIVE',

    CONSTRAINT "encryption_keys_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "encryption_keys_scope_project_id_check" CHECK (
        ("scope" = 'INSTANCE' AND "project_id" IS NULL)
        OR ("scope" = 'PROJECT' AND "project_id" IS NOT NULL)
    ),
    CONSTRAINT "encryption_keys_version_check" CHECK ("version" > 0)
);

-- Partial unique indexes for PostgreSQL 12+ (NULLS NOT DISTINCT needs 15+).
-- The keyring creates a scope's first key with INSERT ... ON CONFLICT DO NOTHING,
-- so concurrent pods agree on one key per scope and version.
CREATE UNIQUE INDEX IF NOT EXISTS "encryption_keys_instance_version_key" ON "encryption_keys"("version") WHERE "scope" = 'INSTANCE';
CREATE UNIQUE INDEX IF NOT EXISTS "encryption_keys_project_id_version_key" ON "encryption_keys"("project_id", "version") WHERE "scope" = 'PROJECT';
