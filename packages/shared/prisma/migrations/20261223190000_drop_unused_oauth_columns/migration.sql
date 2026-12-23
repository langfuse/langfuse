-- AlterTable
ALTER TABLE "oauth_clients" DROP COLUMN "allowed_scopes",
DROP COLUMN "redirect_uris";

-- AlterTable
ALTER TABLE "oauth_tokens" DROP COLUMN "retried_at";
