ALTER TABLE "notebook_revision_documents"
    ADD COLUMN "live_blocks_indexed" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "notebook_revision_live_blocks" (
    "notebook_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "document_id" TEXT NOT NULL,
    "block_id" TEXT NOT NULL,
    "definition" TEXT NOT NULL,

    CONSTRAINT "notebook_revision_live_blocks_pkey" PRIMARY KEY ("notebook_id", "revision", "document_id", "block_id"),
    CONSTRAINT "notebook_live_blocks_document_fkey" FOREIGN KEY ("notebook_id", "revision", "document_id")
        REFERENCES "notebook_revision_documents" ("notebook_id", "revision", "document_id") ON DELETE CASCADE ON UPDATE CASCADE
);
