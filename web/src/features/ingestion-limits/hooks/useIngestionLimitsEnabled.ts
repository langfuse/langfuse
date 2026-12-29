import { useSession } from "next-auth/react";

export function useIngestionLimitsEnabled(): boolean {
  return useSession().data?.environment.ingestionLimitsEnabled === true;
}
