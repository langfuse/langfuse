const HALO_CHAT_PATHNAMES = [
  "/project/[projectId]/halo",
  "/project/[projectId]/halo/chats/[conversationId]",
] as const;

export function isHaloChatPathname(pathname: string): boolean {
  return HALO_CHAT_PATHNAMES.some((candidate) => candidate === pathname);
}
