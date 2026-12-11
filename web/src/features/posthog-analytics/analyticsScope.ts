import { env } from "@/src/env.mjs";

let organizationOfProject: ReadonlyMap<string, string> = new Map();

/** Remembers which organization each of the signed-in user's projects belongs to; an empty list forgets them. */
export function setAnalyticsProjects(
  organizations: { id: string; projects: { id: string }[] }[],
) {
  organizationOfProject = new Map(
    organizations.flatMap((organization) =>
      organization.projects.map((project) => [project.id, organization.id]),
    ),
  );
}

/**
 * The organization and project of the page this tab shows, read when an event is sent: from the address, so two tabs
 * on different projects each report their own. Pages outside a project or organization, and a server render, report
 * neither.
 */
export function analyticsScope(pathname?: string): {
  organizationId?: string;
  projectId?: string;
} {
  const current =
    pathname ??
    (typeof window === "undefined" ? undefined : window.location.pathname);
  if (current === undefined) return {};
  const path = current.slice((env.NEXT_PUBLIC_BASE_PATH ?? "").length);
  const projectId = /^\/project\/([^/?#]+)/.exec(path)?.[1];
  const organizationId =
    /^\/organization\/([^/?#]+)/.exec(path)?.[1] ??
    (projectId ? organizationOfProject.get(projectId) : undefined);
  return {
    ...(organizationId && { organizationId }),
    ...(projectId && { projectId }),
  };
}
