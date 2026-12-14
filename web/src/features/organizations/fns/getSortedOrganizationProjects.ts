export type ProjectSortOrder = "asc" | "desc";

export function getSortedOrganizationProjects<T extends { name: string }>(
  projects: T[],
  {
    search,
    sort,
  }: {
    search?: string;
    sort?: ProjectSortOrder;
  },
): T[] {
  const needle = search?.toLowerCase();
  const filtered =
    needle === undefined || needle.length === 0
      ? projects
      : projects.filter((project) =>
          project.name.toLowerCase().includes(needle),
        );

  if (sort === "asc") {
    return filtered.toSorted((a, b) =>
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
    );
  }

  if (sort === "desc") {
    return filtered.toSorted((a, b) =>
      b.name.localeCompare(a.name, "en", { sensitivity: "base" }),
    );
  }

  return filtered;
}
