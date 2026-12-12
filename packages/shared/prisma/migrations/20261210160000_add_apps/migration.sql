CREATE TABLE "apps" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "apps_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "apps_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "app_versions" (
  "app_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL CHECK ("version" > 0),
  "html" TEXT,
  "external_url" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "app_versions_pkey" PRIMARY KEY ("app_id", "version"),
  CONSTRAINT "app_versions_source_check" CHECK (("html" IS NOT NULL) <> ("external_url" IS NOT NULL)),
  CONSTRAINT "app_versions_html_size_check" CHECK (octet_length("html") <= 1000000),
  CONSTRAINT "app_versions_app_id_fkey" FOREIGN KEY ("app_id") REFERENCES "apps"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "app_placements" (
  "id" TEXT NOT NULL,
  "app_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "surface" TEXT NOT NULL CHECK ("surface" IN ('app', 'annotation_queue', 'dashboard_widget', 'tool_call')),
  "config" JSONB NOT NULL DEFAULT '{}',
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  CONSTRAINT "app_placements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "app_placements_app_id_fkey" FOREIGN KEY ("app_id") REFERENCES "apps"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "app_placements_app_id_version_fkey" FOREIGN KEY ("app_id", "version") REFERENCES "app_versions"("app_id", "version") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "apps_project_id_idx" ON "apps"("project_id");
CREATE INDEX "app_placements_app_id_version_idx" ON "app_placements"("app_id", "version");
