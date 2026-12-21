import { type Route } from "../routes";

export type NavigationItem = Omit<Route, "children" | "items" | "isActive"> & {
  url: string;
  isActive: boolean;
  disabledReason?: string;
  items?: NavigationItem[];
  /** Listed beneath the item in the expanded sidebar only; unlike `items`, the command menu does not flatten them. */
  sidebarLinks?: { title: string; url: string }[];
};
