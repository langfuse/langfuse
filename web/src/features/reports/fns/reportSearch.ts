export function reportSearch(asPath: string) {
  const pathnameAndSearch = asPath.split("#", 1)[0];
  const searchStart = pathnameAndSearch.indexOf("?");
  return searchStart === -1 ? "" : pathnameAndSearch.slice(searchStart + 1);
}
