import { type Session } from "next-auth";

import { UnauthorizedError } from "@langfuse/shared";

import { type AuthorizationContext } from "@/src/features/auth/policy/types";

/** sessionAuthorizationContext is the principal and policies a signed-in session resolved to */
export function sessionAuthorizationContext({
  principal,
  policies,
}: Pick<Session, "principal" | "policies">): AuthorizationContext {
  if (!principal) throw new UnauthorizedError("Session has no principal");
  return { principal, policies };
}
