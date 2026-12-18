-- CreateEnum
CREATE TYPE "BlobStorageIntegrationScope" AS ENUM ('PROJECT', 'ORGANIZATION');

-- Created before the primary key moves, so project_id stays unique throughout
-- and upserts on it keep working.
CREATE UNIQUE INDEX "blob_storage_integrations_project_id_key" ON "blob_storage_integrations"("project_id");

-- The default fills id for rows inserted while the migration runs. Existing
-- rows keep their project id as their id.
ALTER TABLE "blob_storage_integrations" ADD COLUMN "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text;
UPDATE "blob_storage_integrations" SET "id" = "project_id";

-- project_id keeps its unique index and foreign key, but is null for
-- organization rows.
ALTER TABLE "blob_storage_integrations" DROP CONSTRAINT "blob_storage_integrations_pkey",
ADD CONSTRAINT "blob_storage_integrations_pkey" PRIMARY KEY ("id"),
ALTER COLUMN "project_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "blob_storage_integrations" ADD COLUMN "scope" "BlobStorageIntegrationScope" NOT NULL DEFAULT 'PROJECT',
ADD COLUMN "org_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "blob_storage_integrations_org_id_key" ON "blob_storage_integrations"("org_id");

-- AddForeignKey
ALTER TABLE "blob_storage_integrations" ADD CONSTRAINT "blob_storage_integrations_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A row belongs to exactly one owner, set by its scope. Prisma can't express this.
ALTER TABLE "blob_storage_integrations" ADD CONSTRAINT "blob_storage_integrations_scope_owner_check" CHECK (
  ("scope" = 'PROJECT' AND "project_id" IS NOT NULL AND "org_id" IS NULL)
  OR ("scope" = 'ORGANIZATION' AND "org_id" IS NOT NULL AND "project_id" IS NULL)
);
