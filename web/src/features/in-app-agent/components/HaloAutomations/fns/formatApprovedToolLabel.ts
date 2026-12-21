export function formatApprovedToolLabel(toolName: string): string {
  const words = toolName
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());

  if (words.length === 0) {
    return toolName;
  }

  return [
    words[0][0].toUpperCase() + words[0].slice(1),
    ...words.slice(1),
  ].join(" ");
}
