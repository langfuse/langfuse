import { useRouter } from "next/router";
import {
  decodePopup,
  encodePopup,
  type ViewLocation,
  type ViewNavigation,
} from "@/src/features/views/page/location";

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function queryString(entries: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined && value !== "") query.set(key, value);
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

/** `/views/<id>/<page>/<param>?tab=&popup=<page>/<param>` */
export function usePathViewNavigation(
  projectId: string,
  viewId: string,
): ViewNavigation {
  const router = useRouter();
  const path = router.query.path;
  const segments = typeof path === "string" ? [path] : (path ?? []);
  const location: ViewLocation = {
    slug: segments[0],
    param: segments[1],
    tab: single(router.query.tab),
    popup: decodePopup(single(router.query.popup)),
  };
  const hrefFor = (next: ViewLocation) => {
    const base = `/project/${encodeURIComponent(projectId)}/views/${encodeURIComponent(viewId)}`;
    const slug = next.slug ? `/${encodeURIComponent(next.slug)}` : "";
    const param =
      next.slug && next.param !== undefined
        ? `/${encodeURIComponent(next.param)}`
        : "";
    return `${base}${slug}${param}${queryString({
      tab: next.tab,
      popup: encodePopup(next.popup),
      mode: single(router.query.mode),
      dateRange: single(router.query.dateRange),
    })}`;
  };
  return {
    location,
    hrefFor,
    navigate: (next) =>
      router.push(hrefFor(next), undefined, { shallow: true }),
  };
}

/** Home keeps its own URL, so the view location lives in query params. */
export function useHomeViewNavigation(projectId: string): ViewNavigation {
  const router = useRouter();
  const location: ViewLocation = {
    slug: single(router.query.page),
    param: single(router.query.param),
    tab: single(router.query.tab),
    popup: decodePopup(single(router.query.popup)),
  };
  const hrefFor = (next: ViewLocation) =>
    `/project/${encodeURIComponent(projectId)}${queryString({
      page: next.slug,
      param: next.param,
      tab: next.tab,
      popup: encodePopup(next.popup),
      dateRange: single(router.query.dateRange),
    })}`;
  return {
    location,
    hrefFor,
    navigate: (next) =>
      router.push(hrefFor(next), undefined, { shallow: true }),
  };
}
