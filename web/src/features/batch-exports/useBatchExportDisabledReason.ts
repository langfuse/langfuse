import { useSession } from "next-auth/react";

export function useBatchExportDisabledReason() {
  const { data: session } = useSession();
  return session?.environment.batchExportsDisabledByInstance
    ? "Batch exports are disabled on this instance by your administrator."
    : undefined;
}
