CREATE TABLE IF NOT EXISTS "gateway_virtual_models" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "steps" JSONB NOT NULL DEFAULT '[]',
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateway_virtual_models_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gateway_virtual_models_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_virtual_models_created_by_fkey"
        FOREIGN KEY ("created_by") REFERENCES "users"("id")
        ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "gateway_virtual_models_organization_id_idx"
    ON "gateway_virtual_models"("organization_id");

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_virtual_models_organization_id_slug_key"
    ON "gateway_virtual_models"("organization_id", "slug");
