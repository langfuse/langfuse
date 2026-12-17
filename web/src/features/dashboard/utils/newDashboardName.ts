/** Default name of a dashboard created without asking for one, e.g. "Trang's dashboard, Dec 4, 15:56". */
export function getNewDashboardName(
  userName: string | null | undefined,
  now: Date,
) {
  const firstName = userName?.trim().split(/\s+/)[0];
  const date = now.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
  const time = now.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${firstName ? `${firstName}'s dashboard` : "New dashboard"}, ${date}, ${time}`;
}

/** Template card label: the dashboard name without its "Langfuse " prefix. */
export function getTemplateDisplayName(name: string) {
  return name.replace(/^Langfuse /, "");
}
