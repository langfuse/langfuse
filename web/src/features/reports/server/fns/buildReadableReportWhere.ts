import { type Prisma } from "@langfuse/shared/src/db";

export function buildReadableReportWhere(
  projectId: string,
  viewerId: string,
): Prisma.ReportWhereInput {
  return {
    projectId,
    OR: [{ visibility: "PROJECT" }, { ownerId: viewerId }],
  };
}
