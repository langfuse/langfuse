export function withReportSearch(pathname: string, search: string) {
  return search ? `${pathname}?${search}` : pathname;
}
