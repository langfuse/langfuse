import { fn } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { apiKeysEmptyState } from "@/src/features/apiKeys/fns/apiKeysEmptyState";
import { UserApiKeyTable } from "./UserApiKeyTable";

const meta = preview.meta({ component: UserApiKeyTable });

const ownKey = {
  id: "key-1",
  name: "Local scripts",
  displaySecretKey: "sk-lf-...1a2b",
  role: "MEMBER" as const,
  owner: {
    name: "Ada Lovelace",
    image: "https://i.pravatar.cc/150?u=ada@example.com",
  },
  isOwn: true,
  expiresAt: new Date("2099-01-01T12:00:00Z"),
  createdAt: new Date("2026-06-02"),
};

const callbacks = {
  onEditName: fn(),
  onViewPermissions: fn(),
  onDelete: fn(),
  setOrderBy: fn(),
};

export const Default = meta.story({
  args: {
    ...callbacks,
    data: {
      status: "success",
      data: [
        ownKey,
        {
          ...ownKey,
          id: "key-2",
          name: "Admin tooling",
          displaySecretKey: "sk-lf-...3c4d",
          role: "ADMIN",
          expiresAt: null,
          limit: {
            label: "Limited by your permissions",
            isHeld: (permission) =>
              permission.resourceKind === "project" ||
              permission.action === "organizationSettings:read",
          },
        },
        {
          ...ownKey,
          id: "key-3",
          name: null,
          displaySecretKey: "sk-lf-...5e6f",
          owner: { name: "Grace Hopper" },
          isOwn: false,
        },
      ],
    },
    pagination: {
      mode: "offset",
      totalCount: 3,
      state: { pageIndex: 0, pageSize: 10 },
      onChange: fn(),
    },
  },
});

export const Empty = meta.story({
  args: {
    ...callbacks,
    data: { status: "success", data: [] },
    tableEmptyState: apiKeysEmptyState({
      title: "No user API keys",
      description:
        "Create one to call the API with your own permissions. It stops working if you leave the organization.",
    }),
  },
});
