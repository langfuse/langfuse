const TONE_CLASSES = [
  "bg-light-violet text-dark-violet",
  "bg-light-yellow text-dark-yellow",
  "bg-light-teal text-dark-teal",
  "bg-light-blue text-dark-blue",
  "bg-light-green text-dark-green",
  "bg-light-red text-dark-red",
] as const;

export function getMcpServerInitialsBadge(serverName: string): {
  initials: string;
  toneClassName: string;
} {
  const parts = serverName
    .trim()
    .split(/[-_\s]+/)
    .filter((part) => part.length > 0);

  let initials = "MC";
  if (parts.length >= 2) {
    initials = `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  } else if (parts.length === 1) {
    initials = parts[0]!.slice(0, 2).toUpperCase();
  }

  let hash = 0;
  for (let index = 0; index < serverName.length; index += 1) {
    hash = (hash * 31 + serverName.charCodeAt(index)) % TONE_CLASSES.length;
  }

  return {
    initials,
    toneClassName: TONE_CLASSES[Math.abs(hash) % TONE_CLASSES.length]!,
  };
}
