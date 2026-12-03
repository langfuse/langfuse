import {
  InvalidRequestError,
  PROMPT_TAG_MAX_LENGTH,
  PROMPT_TAG_MAX_LENGTH_ERROR,
} from "@langfuse/shared";

/**
 * Rejects tags longer than the limit. Tags already stored on the prompt are
 * accepted as they are, so callers that re-send them keep working.
 */
export const assertPromptTagLengths = (
  tags: string[],
  storedTags: string[],
) => {
  const stored = new Set(storedTags);
  const tooLong = tags.filter(
    (tag) => tag.length > PROMPT_TAG_MAX_LENGTH && !stored.has(tag),
  );
  if (tooLong.length > 0) {
    throw new InvalidRequestError(
      `${PROMPT_TAG_MAX_LENGTH_ERROR}: ${tooLong.join(", ")}`,
    );
  }
};
