-- OAuth grants are bound to an organization only: requests name their project.
ALTER TABLE "oauth_grant_projects" DROP CONSTRAINT "oauth_grant_projects_project_id_fkey";
DROP INDEX "oauth_grant_projects_project_id_idx";
ALTER TABLE "oauth_grant_projects" DROP COLUMN "project_id";

ALTER TABLE "oauth_grant_projects" RENAME TO "oauth_grant_organizations";
ALTER TABLE "oauth_grant_organizations" RENAME CONSTRAINT "oauth_grant_projects_pkey" TO "oauth_grant_organizations_pkey";
ALTER TABLE "oauth_grant_organizations" RENAME CONSTRAINT "oauth_grant_projects_user_id_fkey" TO "oauth_grant_organizations_user_id_fkey";
ALTER INDEX "oauth_grant_projects_user_id_idx" RENAME TO "oauth_grant_organizations_user_id_idx";
ALTER INDEX "oauth_grant_projects_org_id_user_id_idx" RENAME TO "oauth_grant_organizations_org_id_user_id_idx";
