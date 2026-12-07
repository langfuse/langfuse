-- CreateTable
CREATE TABLE "notebooks" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notebooks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notebook_revisions" (
    "notebook_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "author_id" TEXT,
    "edited_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "layout" JSONB NOT NULL DEFAULT '{"kind":"default"}',

    CONSTRAINT "notebook_revisions_pkey" PRIMARY KEY ("notebook_id","number")
);

-- CreateTable
CREATE TABLE "notebook_revision_documents" (
    "notebook_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "document_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "properties" JSONB NOT NULL DEFAULT '{}',
    "jsonl" TEXT NOT NULL,

    CONSTRAINT "notebook_revision_documents_pkey" PRIMARY KEY ("notebook_id","revision","document_id")
);

-- CreateIndex
CREATE INDEX "notebooks_project_id_owner_id_idx" ON "notebooks"("project_id", "owner_id");

-- CreateIndex
CREATE INDEX "notebooks_owner_id_idx" ON "notebooks"("owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "notebooks_id_project_id_key" ON "notebooks"("id", "project_id");

-- AddForeignKey
ALTER TABLE "notebooks" ADD CONSTRAINT "notebooks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notebooks" ADD CONSTRAINT "notebooks_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notebook_revisions" ADD CONSTRAINT "notebook_revisions_notebook_id_fkey" FOREIGN KEY ("notebook_id") REFERENCES "notebooks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notebook_revision_documents" ADD CONSTRAINT "notebook_revision_documents_notebook_id_revision_fkey" FOREIGN KEY ("notebook_id", "revision") REFERENCES "notebook_revisions"("notebook_id", "number") ON DELETE CASCADE ON UPDATE CASCADE;
