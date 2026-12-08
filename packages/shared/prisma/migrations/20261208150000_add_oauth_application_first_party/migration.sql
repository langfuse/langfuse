-- AlterTable
ALTER TABLE "oauth_applications" ADD COLUMN "is_first_party" BOOLEAN NOT NULL DEFAULT false;
