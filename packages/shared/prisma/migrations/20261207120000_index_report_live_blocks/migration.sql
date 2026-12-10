ALTER TABLE "report_revision_documents"
    ADD COLUMN "live_blocks_indexed" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "report_revision_live_blocks" (
    "report_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "document_id" TEXT NOT NULL,
    "block_id" TEXT NOT NULL,
    "definition" TEXT NOT NULL,

    CONSTRAINT "report_revision_live_blocks_pkey" PRIMARY KEY ("report_id", "revision", "document_id", "block_id"),
    CONSTRAINT "report_live_blocks_document_fkey" FOREIGN KEY ("report_id", "revision", "document_id")
        REFERENCES "report_revision_documents" ("report_id", "revision", "document_id") ON DELETE CASCADE ON UPDATE CASCADE
);
