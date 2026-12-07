/** Whether a project ID list, where "*" alone means every project, selects `projectId`. */
export const isProjectSelected = (
  projectIds: string[],
  projectId: string,
): boolean => projectIds.includes("*") || projectIds.includes(projectId);
