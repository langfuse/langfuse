BEGIN;

ALTER TABLE "views" RENAME COLUMN "patch" TO "definition";
ALTER TABLE "views" ADD COLUMN "description" TEXT;
ALTER TABLE "views" ADD COLUMN "is_home" BOOLEAN NOT NULL DEFAULT false;

-- At most one view per project replaces the Home dashboard.
CREATE UNIQUE INDEX "views_project_id_home_key" ON "views"("project_id") WHERE "is_home";

COMMIT;
