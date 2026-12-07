import { useSession } from "next-auth/react";
import { canAuthorDashboardBlocks } from "../utils";

export function useCanAuthorDashboardWidgets(projectId: string | undefined) {
  const { data: session } = useSession();
  return canAuthorDashboardBlocks(session, projectId);
}
