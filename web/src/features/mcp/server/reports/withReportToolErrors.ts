import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { UserInputError } from "../../core/errors";

export async function withReportToolErrors<T>(
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw new UserInputError(
        error.issues
          .map(({ path, message }) => `${path.join(".")}: ${message}`)
          .join("; "),
      );
    }
    if (
      error instanceof TRPCError &&
      ["BAD_REQUEST", "CONFLICT", "NOT_FOUND"].includes(error.code)
    ) {
      throw new UserInputError(error.message);
    }
    throw error;
  }
}
