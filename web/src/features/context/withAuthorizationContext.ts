import { UnauthorizedError } from "@langfuse/shared";

import { type AuthorizationContext } from "@/src/features/auth/policy/types";

/** signInRequiredMessage is the 401 message for an anonymous caller */
export const signInRequiredMessage = "Sign in required";

/** withAuthorizationContext adds auth's principal and policies to ctx, or throws a 401 */
export function withAuthorizationContext<C extends object>(
  ctx: C,
  auth: Partial<AuthorizationContext> | null,
): C & AuthorizationContext {
  if (!auth?.principal) throw new UnauthorizedError(signInRequiredMessage);
  return { ...ctx, principal: auth.principal, policies: auth.policies ?? [] };
}
