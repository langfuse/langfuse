import { useMemo } from "react";
import { useSession } from "next-auth/react";

import { type AuthorizationContext } from "@/src/features/auth/policy/types";

/** useSessionAuthorizationContext is the session's principal and policies, if signed in */
export function useSessionAuthorizationContext():
  | AuthorizationContext
  | undefined {
  const { data: session } = useSession();
  const principal = session?.principal;
  const policies = session?.policies;
  return useMemo(() => {
    if (!principal || !policies) return undefined;
    return { principal, policies };
  }, [principal, policies]);
}
