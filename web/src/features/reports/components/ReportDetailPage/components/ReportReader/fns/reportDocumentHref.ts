export function reportDocumentHref(
  reportPath: string,
  documentId: string | undefined,
  revision: number | undefined,
  search: string | undefined,
) {
  const query = new URLSearchParams(search);
  if (revision === undefined) query.delete("revision");
  else query.set("revision", String(revision));
  const pathname = documentId
    ? `${reportPath}/${encodeURIComponent(documentId)}`
    : reportPath;
  const queryString = query.toString();
  return queryString ? `${pathname}?${queryString}` : pathname;
}
