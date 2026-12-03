CREATE TABLE "notebooks" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "notebooks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notebooks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "notebooks_id_project_id_key" ON "notebooks"("id", "project_id");
CREATE INDEX "notebooks_project_id_id_idx" ON "notebooks"("project_id", "id");

CREATE TABLE "notebook_revisions" (
    "notebook_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "author_id" TEXT,
    "edited_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "layout" JSONB NOT NULL DEFAULT '{"kind":"default"}',
    CONSTRAINT "notebook_revisions_pkey" PRIMARY KEY ("notebook_id", "number"),
    CONSTRAINT "notebook_revisions_notebook_id_fkey" FOREIGN KEY ("notebook_id") REFERENCES "notebooks"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "notebook_revision_documents" (
    "notebook_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "document_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "properties" JSONB NOT NULL DEFAULT '{}',
    "jsonl" TEXT NOT NULL,
    CONSTRAINT "notebook_revision_documents_pkey" PRIMARY KEY ("notebook_id", "revision", "document_id"),
    CONSTRAINT "notebook_revision_documents_notebook_id_revision_fkey" FOREIGN KEY ("notebook_id", "revision") REFERENCES "notebook_revisions"("notebook_id", "number") ON DELETE CASCADE ON UPDATE CASCADE
);
