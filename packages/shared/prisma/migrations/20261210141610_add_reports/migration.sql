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
CREATE TABLE "report_revisions" (
    "report_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "author_id" TEXT,
    "edited_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "layout" JSONB NOT NULL DEFAULT '{"kind":"default"}',

    CONSTRAINT "report_revisions_pkey" PRIMARY KEY ("report_id","number")
);

-- CreateTable
CREATE TABLE "report_revision_documents" (
    "report_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "document_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "properties" JSONB NOT NULL DEFAULT '{}',
    "blocks" JSONB NOT NULL,

    CONSTRAINT "report_revision_documents_pkey" PRIMARY KEY ("report_id","revision","document_id")
);

-- CreateTable
CREATE TABLE "report_revision_live_blocks" (
    "report_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "document_id" TEXT NOT NULL,
    "block_id" TEXT NOT NULL,
    "definition" TEXT NOT NULL,

    CONSTRAINT "report_revision_live_blocks_pkey" PRIMARY KEY ("report_id","revision","document_id","block_id")
);

-- CreateIndex
CREATE INDEX "reports_project_id_owner_id_idx" ON "reports"("project_id", "owner_id");

-- CreateIndex
CREATE INDEX "reports_owner_id_idx" ON "reports"("owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "reports_id_project_id_key" ON "reports"("id", "project_id");

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_revisions" ADD CONSTRAINT "report_revisions_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_revision_documents" ADD CONSTRAINT "report_revision_documents_report_id_revision_fkey" FOREIGN KEY ("report_id", "revision") REFERENCES "report_revisions"("report_id", "number") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_revision_live_blocks" ADD CONSTRAINT "report_live_blocks_document_fkey" FOREIGN KEY ("report_id", "revision", "document_id") REFERENCES "report_revision_documents"("report_id", "revision", "document_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keep the document block shape enforced in PostgreSQL.
ALTER TABLE "report_revision_documents" ADD CONSTRAINT "report_revision_documents_blocks_array" CHECK (jsonb_typeof("blocks") = 'array');
