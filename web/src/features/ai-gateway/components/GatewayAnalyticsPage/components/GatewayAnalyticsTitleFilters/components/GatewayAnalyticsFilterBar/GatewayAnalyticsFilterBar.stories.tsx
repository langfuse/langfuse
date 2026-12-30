import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import {
  GatewayAnalyticsFilterBar,
  type GatewayAnalyticsFilterBarProps,
} from "./GatewayAnalyticsFilterBar";

const meta = preview.meta({
  component: GatewayAnalyticsFilterBar,
  args: {
    showGroupFilter: false,
    showUserFilter: true,
    group: {
      values: [],
      options: [
        { value: "grp-eng", label: "Engineering" },
        { value: "grp-ml", label: "ML Platform" },
      ],
      onValueChange: fn(),
    },
    user: {
      values: [],
      options: [
        { value: "user-1", label: "Alice" },
        { value: "user-2", label: "Bob" },
      ],
      onValueChange: fn(),
    },
    apiKey: {
      values: [],
      options: [
        { value: "key-1", label: "CI key" },
        { value: "key-2", label: "Local dev" },
      ],
      onValueChange: fn(),
    },
  } satisfies GatewayAnalyticsFilterBarProps,
});

export const WithoutGroups = meta.story({});

export const WithGroups = meta.story({
  args: { showGroupFilter: true },
});

export const WithGroupsSelected = meta.story({
  args: {
    showGroupFilter: true,
    group: {
      values: ["grp-eng", "grp-ml"],
      options: [
        { value: "grp-eng", label: "Engineering" },
        { value: "grp-ml", label: "ML Platform" },
      ],
      onValueChange: fn(),
    },
  },
});

export const MemberOnly = meta.story({
  args: {
    showGroupFilter: false,
    showUserFilter: false,
  },
});
