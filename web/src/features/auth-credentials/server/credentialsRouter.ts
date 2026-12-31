import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "@/src/server/api/trpc";
import { setPasswordWithEmailCode } from "@/src/features/auth-credentials/lib/credentialsServerUtils";
import { burnEmailCodesAfterFailedAttempt } from "@/src/features/auth-credentials/server/emailCodeFailureLimiter";
import { TRPCError } from "@trpc/server";
import { passwordSchema } from "@/src/features/auth/lib/signupSchema";

export const credentialsRouter = createTRPCRouter({
  resetPassword: publicProcedure
    .input(
      z.object({
        email: z.email(),
        token: z.string().regex(/^\d{6}$/, {
          message: "Verification code must be 6 digits.",
        }),
        password: passwordSchema,
        // only the setup-password step records sign-up steps
        intent: z.enum(["setup", "reset"]).optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const normalizedEmail = input.email.toLowerCase();
      // Public procedures still receive the session when a cookie is present;
      // it is only optional. Logged-out recovery has none. When a user changes
      // their password from account settings, the code must belong to the
      // signed-in account so a stale session cannot reset someone else's.
      const sessionEmail = ctx.session?.user?.email?.toLowerCase();
      if (sessionEmail && sessionEmail !== normalizedEmail) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Verification code does not match the signed-in account.",
        });
      }

      const codeCheck = await setPasswordWithEmailCode({
        email: normalizedEmail,
        token: input.token,
        password: input.password,
        intent: input.intent,
      });
      if (codeCheck !== "ok") {
        await burnEmailCodesAfterFailedAttempt(normalizedEmail);
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message:
            'This code is wrong or has expired. Use "Send another code" to get a new one.',
        });
      }
    }),
});
