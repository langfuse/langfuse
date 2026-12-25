import { type ReportOverviewItem } from "../components/ReportCardGrid/ReportCardGrid";

export function filterReports(
  reports: readonly ReportOverviewItem[],
  query: string,
): ReportOverviewItem[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return [...reports];
  }

  return reports.filter((report) => {
    if (report.title.toLowerCase().includes(normalizedQuery)) {
      return true;
    }
    if (
      report.preview.headings.some((heading) =>
        heading.toLowerCase().includes(normalizedQuery),
      )
    ) {
      return true;
    }
    if (report.preview.excerpt?.toLowerCase().includes(normalizedQuery)) {
      return true;
    }
    const ownerName = report.owner?.name?.toLowerCase() ?? "";
    const ownerEmail = report.owner?.email?.toLowerCase() ?? "";
    return (
      ownerName.includes(normalizedQuery) ||
      ownerEmail.includes(normalizedQuery)
    );
  });
}
