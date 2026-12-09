-- Gateway grants are bound to an organization, without a project.
ALTER TABLE "oauth_grant_projects" ALTER COLUMN "project_id" DROP NOT NULL;
CREATE INDEX "oauth_grant_projects_org_id_user_id_idx" ON "oauth_grant_projects"("org_id", "user_id");

-- The AI gateway identifies a caller by the hash of its credential.
ALTER TABLE "oidc_provider_records" ADD COLUMN "token_hash" TEXT;
CREATE INDEX "oidc_provider_records_token_hash_idx" ON "oidc_provider_records"("token_hash");
