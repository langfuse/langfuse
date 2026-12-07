import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  authenticatedProcedure,
  createTRPCRouter,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";

import {
  AuthorizationRequestSchema,
  errorRedirectUrl,
  validateAuthorizationRequest,
  type AuthorizationRequest,
} from "./authorizationRequest";
import { OAuthError, UnsafeAuthorizationRequestError } from "./errors";
import { approveAuthorization, denyAuthorization } from "./grants";
import {
  disconnectApp,
  listProjectConnectedApps,
  listUserConnectedApps,
} from "./grantManagement";
import { describeRedirectTarget } from "./redirectUris";
import {
  getAuthorizationServerMetadata,
  getIssuer,
  getMcpResourceUrl,
  isOAuthServerEnabled,
} from "./config";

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
  /** serverInfo tells the settings UI whether OAuth sign-in is on and which URLs clients connect to. */
  serverInfo: authenticatedProcedure.query(() => {
    if (!isOAuthServerEnabled()) return { enabled: false as const };
    const metadata = getAuthorizationServerMetadata();
    return {
      enabled: true as const,
      issuer: getIssuer(),
      mcpUrl: getMcpResourceUrl(),
      metadataUrl: `${getIssuer()}/.well-known/oauth-authorization-server`,
      endpoints: {
        authorize: metadata.authorization_endpoint,
        token: metadata.token_endpoint,
        register: metadata.registration_endpoint,
        revoke: metadata.revocation_endpoint,
      },
    };
  }),

  /** myConnectedApps lists the apps the signed-in user has authorized, across projects. */
  myConnectedApps: authenticatedProcedure.query(({ ctx }) => {
    assertEnabled();
    return listUserConnectedApps(ctx.session.user.id);
  }),

  /** projectConnectedApps lists the apps authorized for a project; member managers see everyone's. */
  projectConnectedApps: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .query(({ ctx, input }) => {
      assertEnabled();
      return listProjectConnectedApps(ctx.session, input.projectId);
    }),

  /** disconnectApp revokes a grant and every token issued under it. */
  disconnectApp: authenticatedProcedure
    .input(z.object({ grantId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      assertEnabled();
      await disconnectApp(ctx.session, input.grantId);
    }),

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
          redirectTarget: describeRedirectTarget(validated.redirectUri),
          requestedAccess: validated.requestedAccess,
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
