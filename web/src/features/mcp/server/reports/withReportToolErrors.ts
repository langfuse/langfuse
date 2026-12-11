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
    throw error;
  }
}
