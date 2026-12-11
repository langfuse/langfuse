-- AlterTable
ALTER TABLE "monitors" ADD COLUMN IF NOT EXISTS "notify_on_recovery" BOOLEAN NOT NULL DEFAULT true;
