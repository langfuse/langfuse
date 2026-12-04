BEGIN;

CREATE TABLE "views" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "project_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "patch" JSONB NOT NULL,

    CONSTRAINT "views_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "views_project_id_idx" ON "views"("project_id");

ALTER TABLE "views" ADD CONSTRAINT "views_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
