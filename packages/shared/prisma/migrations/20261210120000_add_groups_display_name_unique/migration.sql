-- Group names become unique per organization (case-sensitive). Microsoft Entra ID
-- requires SCIM apps to keep group displayName unique and to answer a duplicate
-- POST /Groups with 409.

-- Existing duplicates would block the index. Keep the most recently updated group
-- under its name and suffix the others with their id, so no group or membership is lost.
WITH ranked AS (
    SELECT
        "id",
        ROW_NUMBER() OVER (
            PARTITION BY "org_id", "display_name"
            ORDER BY "updated_at" DESC, "created_at" DESC, "id" DESC
        ) AS rank
    FROM "groups"
)
UPDATE "groups" AS g
SET "display_name" = g."display_name" || ' (' || g."id" || ')'
FROM ranked
WHERE ranked."id" = g."id" AND ranked.rank > 1;

-- The unique index replaces the plain lookup index on the same columns.
DROP INDEX "groups_org_id_display_name_idx";

-- CreateIndex
CREATE UNIQUE INDEX "groups_org_id_display_name_key" ON "groups"("org_id", "display_name");
