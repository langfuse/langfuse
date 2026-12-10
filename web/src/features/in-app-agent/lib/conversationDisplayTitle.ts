import {
  getTextMessageContent,
  isDefaultConversationTitle,
  type AgUiMessage,
} from "@langfuse/shared/in-app-agent";

const QUESTION_TITLE_MAX_LENGTH = 80;

type TitledConversation = {
  title: string | null;
  renamedByUserAt: Date | null;
};

/** True while a conversation has no title of its own, inferred or renamed. */
export function isUntitledConversation(conversation: TitledConversation) {
  return (
    !conversation.renamedByUserAt &&
    isDefaultConversationTitle(conversation.title)
  );
}

/** Text of the first user message in a list of messages. */
export function getFirstQuestion(
  messages: readonly AgUiMessage[],
): string | null {
  const firstUserMessage = messages.find((message) => message.role === "user");

  return firstUserMessage ? getTextMessageContent(firstUserMessage) : null;
}

/**
 * The name to show for a conversation: its own title, or its first question
 * on one line while it has none.
 */
export function getConversationDisplayTitle(
  conversation: TitledConversation,
  firstQuestion: string | null | undefined,
) {
  if (!isUntitledConversation(conversation)) {
    return conversation.title;
  }

  const question = firstQuestion?.replace(/\s+/g, " ").trim();

  if (!question) {
    return conversation.title;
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
