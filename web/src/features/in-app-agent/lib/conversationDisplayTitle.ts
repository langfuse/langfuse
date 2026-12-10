import { isDefaultConversationTitle } from "@langfuse/shared/in-app-agent";

const QUESTION_TITLE_MAX_LENGTH = 80;

function isUserMessage(
  message: unknown,
): message is { role: "user"; content?: unknown } {
  return (
    typeof message === "object" &&
    message !== null &&
    "role" in message &&
    message.role === "user"
  );
}

/** Text of a message, whether its content is a string or parts. */
function getMessageText(content: unknown): string | null {
  if (typeof content === "string") {
    return content;
  }

  if (!Array.isArray(content)) {
    return null;
  }

  const text = content
    .flatMap((part: unknown) =>
      typeof part === "object" &&
      part !== null &&
      "text" in part &&
      typeof part.text === "string"
        ? [part.text]
        : [],
    )
    .join(" ");

  return text || null;
}

/** Text of the first user message in a list of messages. */
export function getFirstQuestion(messages: unknown): string | null {
  if (!Array.isArray(messages)) {
    return null;
  }

  const firstUserMessage = messages.find(isUserMessage);

  return firstUserMessage ? getMessageText(firstUserMessage.content) : null;
}

/**
 * The name to show for a conversation: its own title, or its first question
 * on one line while it has none.
 */
export function getConversationDisplayTitle(
  title: string | null,
  firstQuestion: string | null | undefined,
) {
  if (!isDefaultConversationTitle(title)) {
    return title;
  }

  const question = firstQuestion?.replace(/\s+/g, " ").trim();

  if (!question) {
    return title;
  }

  // Cut by code point so an emoji is never split.
  const characters = Array.from(question);

  return characters.length > QUESTION_TITLE_MAX_LENGTH
    ? `${characters
        .slice(0, QUESTION_TITLE_MAX_LENGTH - 1)
        .join("")
        .trimEnd()}…`
    : question;
}
