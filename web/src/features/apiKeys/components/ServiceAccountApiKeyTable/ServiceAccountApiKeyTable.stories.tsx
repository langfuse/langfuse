import { fn } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { ApiKeysEmptyState } from "@/src/features/apiKeys/components/ApiKeysEmptyState/ApiKeysEmptyState";
import { ServiceAccountApiKeyTable } from "./ServiceAccountApiKeyTable";

const meta = preview.meta({ component: ServiceAccountApiKeyTable });

const organizationKey = {
  id: "key-1",
  name: "Terraform",
  role: "LEGACY_ORGANIZATION_API_KEY" as const,
  resource: { type: "organization" as const, name: "Acme" },
  expiresAt: null,
  createdAt: new Date("2026-06-02"),
  createdBy: {
    name: "Ada Lovelace",
    image: "https://i.pravatar.cc/150?u=ada@example.com",
  },
  canWrite: true,
};

const projectKey = {
  ...organizationKey,
  id: "key-2",
  name: "CI pipeline",
  role: "INGEST" as const,
  resource: { type: "project" as const, id: "project-1", name: "checkout" },
  expiresAt: new Date("2099-01-01T12:00:00Z"),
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
        organizationKey,
        {
          ...organizationKey,
          id: "key-3",
          name: "Analytics export",
          role: "VIEWER",
        },
        projectKey,
        {
          ...projectKey,
          id: "key-4",
          name: "Search backend",
          role: "LEGACY_PROJECT_API_KEY",
          expiresAt: new Date("2020-01-01T12:00:00Z"),
          createdBy: null,
        },
      ],
    },
    pagination: {
      mode: "offset",
      totalCount: 4,
      state: { pageIndex: 0, pageSize: 10 },
      onChange: fn(),
    },
  },
});

export const ReadOnly = meta.story({
  args: {
    ...Default.input.args,
    data: {
      status: "success",
      data: [
        { ...projectKey, canWrite: false },
        { ...projectKey, id: "key-5", name: "Batch jobs", canWrite: false },
      ],
    },
  },
});

export const Loading = meta.story({
  args: { ...callbacks, data: { status: "loading" }, loadingRowCount: 5 },
});

export const Empty = meta.story({
  args: {
    ...callbacks,
    data: { status: "success", data: [] },
    emptyState: (
      <ApiKeysEmptyState
        title="No service account API keys"
        description="Create one for services and integrations, scoped to the organization or a project."
      />
    ),
  },
});
