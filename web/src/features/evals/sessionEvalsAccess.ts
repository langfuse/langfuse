import { type Session } from "next-auth";

export function belongsToSessionEvalsProject(
  user: Session["user"] | undefined,
): boolean {
  return (
    user?.organizations.some((organization) =>
      organization.projects.some(
        (project) => project.sessionEvalsEnabled === true,
      ),
    ) ?? false
  );
}
