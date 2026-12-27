-- CreateTable
CREATE TABLE "reports" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_versions" (
    "report_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "author_id" TEXT,
    "edited_at" TIMESTAMP(3),
    "layout" JSONB NOT NULL DEFAULT '{"kind":"default"}',

    CONSTRAINT "report_versions_pkey" PRIMARY KEY ("report_id","version")
);

-- CreateTable
CREATE TABLE "report_version_documents" (
    "report_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "report_version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "properties" JSONB NOT NULL DEFAULT '{}',
    "blocks" JSONB NOT NULL,
    "deleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "report_version_documents_pkey" PRIMARY KEY ("report_id","report_version","document_id")
);

-- CreateIndex
CREATE INDEX "reports_project_id_owner_id_idx" ON "reports"("project_id", "owner_id");

-- CreateIndex
CREATE INDEX "report_version_documents_report_id_document_id_report_versi_idx" ON "report_version_documents"("report_id", "document_id", "report_version" DESC);

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_versions" ADD CONSTRAINT "report_versions_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_version_documents" ADD CONSTRAINT "report_version_documents_report_id_report_version_fkey" FOREIGN KEY ("report_id", "report_version") REFERENCES "report_versions"("report_id", "version") ON DELETE CASCADE ON UPDATE CASCADE;
