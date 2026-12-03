import { fn } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { ApiKeySettingsTable } from "./ApiKeySettingsTable";

const meta = preview.meta({ component: ApiKeySettingsTable });

const apiKey = {
  id: "key-1",
  createdAt: new Date("2026-09-01"),
  expiresAt: null,
  lastUsedAt: null,
  note: "Production key",
  publicKey: "pk-lf-1234",
  displaySecretKey: "sk-lf-...5678",
  createdByUser: {
    id: "user-1",
    name: "Ada Lovelace",
    email: "ada@example.com",
    image: "https://i.pravatar.cc/150?u=ada@example.com",
  },
  createdByApiKey: null,
  role: "APPLICATION" as const,
};

export const Default = meta.story({
  args: {
    editNameAction: { hasAccess: true, onClick: fn() },
    hasWriteAccess: true,
    onDelete: fn(),
    search: { value: "", onChange: fn() },
    showPermissions: true,
    data: {
      status: "success",
      data: [
        apiKey,
        {
          ...apiKey,
          id: "key-2",
          note: "Expired key",
          expiresAt: new Date("2020-01-01T12:00:00Z"),
          role: "VIEWER",
        },
        {
          ...apiKey,
          id: "key-3",
          note: "Future expiration",
          expiresAt: new Date("2099-01-01T12:00:00Z"),
          role: "ADMIN",
        },
        {
          ...apiKey,
          id: "key-4",
          note: "Key from before permissions",
          role: "LEGACY_PROJECT_API_KEY",
        },
      ],
    },
  },
});

export const Loading = meta.story({
  args: {
    editNameAction: { hasAccess: true, onClick: fn() },
    hasWriteAccess: true,
    onDelete: fn(),
    search: { value: "", onChange: fn() },
    showPermissions: true,
    data: { status: "loading" },
    loadingRowCount: 5,
  },
});

export const WithGatewayKeyFilter = meta.story({
  args: {
    ...Default.input.args,
    showPermissions: false,
    gatewayKeyFilter: {
      includeGatewayKeys: false,
      onIncludeGatewayKeysChange: fn(),
    },
  },
});
