-- AlterTable
ALTER TABLE "halo_automations" ADD COLUMN "approved_tools" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "halo_automation_runs" ADD COLUMN "approved_tools" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
