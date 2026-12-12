-- Group names become unique per organization, ignoring case. Microsoft Entra ID
-- requires SCIM apps to keep group displayName unique and to answer a duplicate
-- POST /Groups with 409. SCIM defines Group displayName as case-insensitive
-- (RFC 7643 §8.7.1 "caseExact": false), so the uniqueness ignores case too.

-- Existing duplicates would block the index. Keep the most recently updated group
-- under its name and number the others (engineering-1, engineering-2, ...), so no group
-- or membership is lost.
WITH ranked AS (
    SELECT
        "id",
        ROW_NUMBER() OVER (
            PARTITION BY "org_id", LOWER("display_name")
            ORDER BY "updated_at" DESC, "created_at" DESC, "id" DESC
        ) AS rank
    FROM "groups"
)
UPDATE "groups" AS g
SET "display_name" = g."display_name" || '-' || (ranked.rank - 1)
FROM ranked
WHERE ranked."id" = g."id" AND ranked.rank > 1;

-- Prisma cannot express expression indexes.
CREATE UNIQUE INDEX "groups_org_id_display_name_key" ON "groups"("org_id", LOWER("display_name"));
