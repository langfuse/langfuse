-- AlterTable
ALTER TABLE "monitors" ADD COLUMN IF NOT EXISTS "alerted_severity" "MonitorSeverity";
