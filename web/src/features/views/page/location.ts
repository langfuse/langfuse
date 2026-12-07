import {
  type ViewDefinition,
  type ViewLink,
  type ViewPage,
} from "@/src/features/views/definition/schema";
import { type Cell } from "@/src/features/views/data/table";
import { type PageParams } from "@/src/features/views/data/template";

/** Where a reader is inside a view: a page, its parameter, a tab, a popup. */
export type ViewLocation = {
  slug?: string;
  param?: string;
  tab?: string;
  popup?: { slug: string; param?: string };
};

export type ViewNavigation = {
  location: ViewLocation;
  navigate: (location: ViewLocation) => void;
  hrefFor: (location: ViewLocation) => string;
};

export function resolvePage(
  definition: ViewDefinition,
  slug: string | undefined,
  param: string | undefined,
): { page: ViewPage; params: PageParams } {
  const page =
    definition.pages.find((candidate) => candidate.slug === slug) ??
    definition.pages[0]!;
  const params: PageParams = page.param
    ? { [page.param.name]: param ?? "" }
    : {};
  return { page, params };
}

/** The location a link leads to from the clicked row. */
export function followLink(
  definition: ViewDefinition,
  location: ViewLocation,
  link: ViewLink,
  row: Record<string, Cell> | undefined,
): ViewLocation | null {
  const target = definition.pages.find((page) => page.id === link.page);
  if (!target) return null;
  const value = link.param ? row?.[link.param] : undefined;
  const param =
    value === null || value === undefined ? undefined : String(value);
  if (link.open === "popup")
    return { ...location, popup: { slug: target.slug, param } };
  return { slug: target.slug, param };
}

export function encodePopup(popup: ViewLocation["popup"]): string | undefined {
  if (!popup) return undefined;
  return popup.param === undefined
    ? popup.slug
    : `${popup.slug}/${popup.param}`;
}

export function decodePopup(
  value: string | undefined,
): ViewLocation["popup"] | undefined {
  if (!value) return undefined;
  const separator = value.indexOf("/");
  return separator === -1
    ? { slug: value }
    : { slug: value.slice(0, separator), param: value.slice(separator + 1) };
}
