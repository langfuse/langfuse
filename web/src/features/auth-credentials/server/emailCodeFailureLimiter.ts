import { RateLimiterRedis, RateLimiterRes } from "rate-limiter-flexible";
import { prisma } from "@langfuse/shared/src/db";
import { logger, redis } from "@langfuse/shared/src/server";

const EMAIL_CODE_FAILURE_POINTS = 5;
const EMAIL_CODE_FAILURE_DURATION_SECONDS = 15 * 60;
const EMAIL_CODE_FAILURE_KEY_PREFIX = "email-code-failure";

let emailCodeFailureLimiter: RateLimiterRedis | null | undefined;

function getEmailCodeFailureLimiter(): RateLimiterRedis | null {
  if (emailCodeFailureLimiter !== undefined) return emailCodeFailureLimiter;
  emailCodeFailureLimiter =
    redis == null
      ? null
      : new RateLimiterRedis({
          storeClient: redis,
          keyPrefix: EMAIL_CODE_FAILURE_KEY_PREFIX,
          points: EMAIL_CODE_FAILURE_POINTS,
          duration: EMAIL_CODE_FAILURE_DURATION_SECONDS,
          rejectIfRedisNotReady: true,
        });
  return emailCodeFailureLimiter;
}

/**
 * Bounds wrong email-code attempts per identifier for the unauthenticated
 * `credentials.resetPassword` mutation. A single wrong guess must not destroy a
 * code the account holder still holds, so the account's remaining codes are
 * burned only once the per-identifier failure budget is spent. Without Redis
 * the previous burn-everything behaviour is kept, so a limiter outage cannot
 * open the door to enumeration.
 */
export async function burnEmailCodesAfterFailedAttempt(
  identifier: string,
): Promise<void> {
  let budgetSpent = true;
  try {
    const limiter = getEmailCodeFailureLimiter();
    if (limiter !== null) {
      budgetSpent = false;
      await limiter.consume(identifier);
    }
  } catch (error) {
    budgetSpent = true;
    if (!(error instanceof RateLimiterRes)) {
      logger.warn("Email code failure limiter unavailable", { error });
    }
  }

  if (budgetSpent) {
    await prisma.verificationToken.deleteMany({ where: { identifier } });
  }
}
