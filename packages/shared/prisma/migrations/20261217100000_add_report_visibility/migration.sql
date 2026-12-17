-- CreateEnum
CREATE TYPE "report_visibility" AS ENUM ('PRIVATE', 'PROJECT');

-- DropForeignKey
ALTER TABLE "reports" DROP CONSTRAINT "reports_owner_id_fkey";

-- AlterTable
ALTER TABLE "reports"
  ALTER COLUMN "owner_id" DROP NOT NULL,
  ADD COLUMN "visibility" "report_visibility" NOT NULL DEFAULT 'PRIVATE';

-- CreateIndex
CREATE INDEX "reports_project_id_visibility_idx" ON "reports"("project_id", "visibility");

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddCheckConstraint
ALTER TABLE "reports" ADD CONSTRAINT "reports_private_requires_owner_check" CHECK ("visibility" = 'PROJECT' OR "owner_id" IS NOT NULL);

-- Delete private reports before deleting their owner so only project-shared reports remain orphaned.
CREATE FUNCTION delete_private_reports_on_user_delete() RETURNS TRIGGER AS $$
BEGIN
  DELETE FROM "reports"
  WHERE "owner_id" = OLD."id"
    AND "visibility" = 'PRIVATE';
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "reports_delete_private_on_user_delete"
BEFORE DELETE ON "users"
FOR EACH ROW
EXECUTE FUNCTION delete_private_reports_on_user_delete();
