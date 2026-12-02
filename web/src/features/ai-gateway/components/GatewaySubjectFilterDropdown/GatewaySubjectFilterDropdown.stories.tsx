import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewaySubjectFilterDropdown } from "./GatewaySubjectFilterDropdown";

const GROUP_OPTIONS = [
  { value: "g1", label: "Engineering", secondaryLabel: "12 members" },
  { value: "g2", label: "Platform", secondaryLabel: "5 members" },
  { value: "g3", label: "Support", secondaryLabel: "8 members" },
];

const USER_OPTIONS = [
  { value: "u1", label: "Ada Andersen", secondaryLabel: "ada@example.com" },
  { value: "u2", label: "Ben Brooks", secondaryLabel: "ben@example.com" },
];

const meta = preview.meta({ component: GatewaySubjectFilterDropdown });

export const GroupsEmpty = meta.story({
  args: {
    ariaLabel: "Filter by groups",
    placeholder: "Groups",
    searchPlaceholder: "Search groups…",
    emptyMessage: "No matching groups.",
    value: [],
    selectedLabel: "",
    options: GROUP_OPTIONS,
    open: false,
    onOpenChange: fn(),
    search: "",
    onSearchChange: fn(),
    onChange: fn(),
  },
});

export const GroupsSelected = meta.story({
  args: {
    ...GroupsEmpty.input.args,
    value: ["g1", "g3"],
    selectedLabel: "Engineering, Support",
  },
});

export const GroupsEnterpriseLocked = meta.story({
  args: {
    ...GroupsEmpty.input.args,
    disabledReason:
      "Groups are available on the Enterprise plan. Upgrade to use them.",
  },
});

export const UsersSelected = meta.story({
  args: {
    ariaLabel: "Filter by users",
    placeholder: "Users",
    searchPlaceholder: "Search users…",
    emptyMessage: "No matching users.",
    value: ["u1"],
    selectedLabel: "Ada Andersen",
    options: USER_OPTIONS,
    open: false,
    onOpenChange: fn(),
    search: "",
    onSearchChange: fn(),
    onChange: fn(),
  },
});
