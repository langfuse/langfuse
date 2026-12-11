export function getGatewayMcpServerInitials(name: string) {
  const words = name
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length >= 2) {
    return `${words[0]![0]}${words[1]![0]}`.toUpperCase();
  }
  const single = words[0] ?? name.trim();
  return (single.slice(0, 2) || "MC").toUpperCase();
}
