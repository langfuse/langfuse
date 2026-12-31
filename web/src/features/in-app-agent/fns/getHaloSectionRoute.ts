import { isHaloChatPathname } from "./isHaloChatPathname";

const HALO_REPORTS_INDEX_PATHNAME = "/project/[projectId]/reports";
const HALO_REPORT_DETAIL_PATHNAME =
  "/project/[projectId]/reports/[reportId]/[[...documentPath]]";
const HALO_AUTOMATIONS_PATHNAME = "/project/[projectId]/halo/automations";

export type HaloSectionRoute =
  | "chat"
  | "reports"
  | "report-detail"
  | "automations";

export function getHaloSectionRoute(pathname: string): HaloSectionRoute | null {
  if (isHaloChatPathname(pathname)) {
    return "chat";
  }

  if (pathname === HALO_REPORTS_INDEX_PATHNAME) {
    return "reports";
  }

  if (pathname === HALO_REPORT_DETAIL_PATHNAME) {
    return "report-detail";
  }

  if (
    pathname === HALO_AUTOMATIONS_PATHNAME ||
    pathname.startsWith(`${HALO_AUTOMATIONS_PATHNAME}/`)
  ) {
    return "automations";
  }

  return null;
}
