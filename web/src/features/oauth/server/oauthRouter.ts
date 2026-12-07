import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  authenticatedProcedure,
  createTRPCRouter,
} from "@/src/server/api/trpc";

import {
  AuthorizationRequestSchema,
  errorRedirectUrl,
  validateAuthorizationRequest,
  type AuthorizationRequest,
} from "./authorizationRequest";
import { OAuthError, UnsafeAuthorizationRequestError } from "./errors";
import { approveAuthorization, denyAuthorization } from "./grants";
import { isOAuthServerEnabled } from "./config";

const DecisionSchema = z.discriminatedUnion("approve", [
  z.object({
    approve: z.literal(true),
    projectId: z.string().min(1),
    access: z.enum(["read", "write"]),
  }),
  z.object({ approve: z.literal(false) }),
]);

function assertEnabled() {
  if (!isOAuthServerEnabled()) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "The OAuth server is not enabled",
    });
  }
}

/** settle runs an authorization step, turning client-visible failures into a redirect and unsafe ones into a 400. */
async function settle(
  request: AuthorizationRequest,
  step: () => Promise<{ redirectUrl: string }>,
): Promise<{ redirectUrl: string }> {
  try {
    return await step();
  } catch (error) {
    if (error instanceof UnsafeAuthorizationRequestError) {
      throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
    }
    if (error instanceof OAuthError && request.redirect_uri) {
      return {
        redirectUrl: errorRedirectUrl(
          request.redirect_uri,
          error,
          request.state,
        ),
      };
    }
    throw error;
  }
}

export const oauthRouter = createTRPCRouter({
  /** getAuthorizationRequest describes a pending authorize request for the consent screen. */
  getAuthorizationRequest: authenticatedProcedure
    .input(AuthorizationRequestSchema)
    .query(async ({ input }) => {
      assertEnabled();
      try {
        const validated = await validateAuthorizationRequest(input);
        return {
          kind: "valid" as const,
          clientName: validated.client.clientName,
          redirectTarget: describeRedirect(validated.redirectUri),
          resource: validated.resource,
        };
      } catch (error) {
        if (error instanceof UnsafeAuthorizationRequestError) {
          return { kind: "invalid" as const, message: error.message };
        }
        if (error instanceof OAuthError && input.redirect_uri) {
          return {
            kind: "redirect" as const,
            redirectUrl: errorRedirectUrl(
              input.redirect_uri,
              error,
              input.state,
            ),
          };
        }
        throw error;
      }
    }),

  /** decide records the signed-in user's consent or refusal and returns where to send the browser. */
  decide: authenticatedProcedure
    .input(
      z.object({
        request: AuthorizationRequestSchema,
        decision: DecisionSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      assertEnabled();
      const { request, decision } = input;
      return settle(request, () =>
        decision.approve
          ? approveAuthorization({
              userId: ctx.session.user.id,
              request,
              projectId: decision.projectId,
              access: decision.access,
            })
          : denyAuthorization(request),
      );
    }),
});

/** describeRedirect names where the code will be sent: a web host, a loopback port, or an app scheme. */
function describeRedirect(redirectUri: string): string {
  const url = new URL(redirectUri);
  if (url.protocol === "http:" || url.protocol === "https:") return url.host;
  return `${url.protocol}//${url.host}`;
}
