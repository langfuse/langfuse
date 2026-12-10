const DEFAULT_TITLE_PATTERN = /^Chat on [A-Za-z]+ at \d{2}:\d{2}$/;

/** Title a conversation is stored with until it gets one of its own. */
export function getDefaultConversationTitle(startedAt: Date) {
  const weekday = startedAt.toLocaleDateString("en-US", { weekday: "long" });
  const hours = String(startedAt.getHours()).padStart(2, "0");
  const minutes = String(startedAt.getMinutes()).padStart(2, "0");

  return `Chat on ${weekday} at ${hours}:${minutes}`;
}

/** True while a conversation has no title of its own. */
export function isDefaultConversationTitle(title: string | null) {
  const trimmedTitle = title?.trim();

  return !trimmedTitle || DEFAULT_TITLE_PATTERN.test(trimmedTitle);
}
