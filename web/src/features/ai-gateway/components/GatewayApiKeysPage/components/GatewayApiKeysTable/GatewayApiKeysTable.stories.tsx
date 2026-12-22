/* eslint-disable @repo/storybook-play-no-implementation-detail-assertions */
import type { ComponentProps } from "react";
import { expect, fn, screen, userEvent, waitFor } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayApiKeysTable } from "./GatewayApiKeysTable";

const meta = preview.meta({ component: GatewayApiKeysTable });

const onEdit = fn();
const onResetBudget = fn();
const onRevoke = fn();
const onPageChange = fn();

const apiKeys = [
  {
    metadata: { user: "Marc Klingen", environment: "production" },
    allowedModels: null,
    spendLimit: { interval: "MONTHLY" as const, limitUsd: 500 },
    hasSeveralSpendLimits: false,
    canResetBudget: true,
    apiKey: {
      id: "gateway-key-production",
      publicKey: "pk-lf-gw-...4fa2",
      displaySecretKey: "sk-lf-gw-...91bc",
      note: "Production application",
      createdAt: new Date("2026-09-04T12:00:00.000Z"),
      expiresAt: new Date("2027-09-04T23:59:59.999Z"),
      userId: "user-marc",
      user: { name: "Marc Klingen", email: "marc@example.com", image: null },
    },
  },
] satisfies Extract<
  ComponentProps<typeof GatewayApiKeysTable>["data"],
  { status: "success" }
>["data"];

const manyApiKeys = Array.from({ length: 30 }, (_, index) => ({
  metadata: {
    environment: index % 2 === 0 ? "production" : "staging",
    region: index % 3 === 0 ? "us" : "eu",
  },
  allowedModels:
    index % 4 === 0
      ? ["openai:*", "anthropic:claude-sonnet-*", "-*preview*"]
      : null,
  spendLimit: null,
  hasSeveralSpendLimits: false,
  canResetBudget: true,
  apiKey: {
    id: `gateway-key-${index + 1}`,
    publicKey: `pk-lf-gw-${String(index + 1).padStart(4, "0")}`,
    displaySecretKey: `sk-lf-gw-...${String(index + 1).padStart(4, "0")}`,
    note: `Application ${index + 1}`,
    createdAt: new Date(Date.UTC(2026, 8, 4 - (index % 28))),
    expiresAt: null,
    userId: memberUserId(index),
    user:
      index % 5 === 0
        ? null
        : { name: `Member ${index + 1}`, email: null, image: null },
  },
})) satisfies Extract<
  ComponentProps<typeof GatewayApiKeysTable>["data"],
  { status: "success" }
>["data"];

const actions = {
  lastUsed: { status: "success", isTracked: true },
  spend: { status: "success" },
  onEdit,
  onResetBudget,
  onRevoke,
  onCreateKey: fn(),
  pagination: {
    mode: "offset",
    totalCount: 1,
    state: { pageIndex: 0, pageSize: 10 },
    onChange: onPageChange,
  },
  search: { value: "", onChange: fn() },
} satisfies Pick<
  ComponentProps<typeof GatewayApiKeysTable>,
  | "lastUsed"
  | "spend"
  | "onEdit"
  | "onResetBudget"
  | "onRevoke"
  | "onCreateKey"
  | "pagination"
  | "search"
>;

const lastUsedCell = (canvas: {
  getAllByRole: (role: "row") => HTMLElement[];
}) => canvas.getAllByRole("row")[1]!.querySelectorAll("td")[4]!;

const budgetCells = (canvas: {
  getAllByRole: (role: "row") => HTMLElement[];
}) =>
  canvas
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.querySelectorAll("td")[3]!);

const budgetApiKeys = (
  [
    [null, undefined],
    [{ interval: "MONTHLY", limitUsd: 100 }, 42.5],
  ] as const
).map(([spendLimit, spentUsd], index) => ({
  ...apiKeys[0]!,
  spendLimit,
  spentUsd,
  apiKey: {
    ...apiKeys[0]!.apiKey,
    id: `gateway-key-budget-${index}`,
    note: `Budget ${index}`,
  },
}));

export const Expirations = meta.story({
  args: {
    data: {
      status: "success",
      data: [
        {
          ...apiKeys[0]!,
          apiKey: {
            ...apiKeys[0]!.apiKey,
            id: "gateway-key-never",
            note: "Never expires",
            expiresAt: null,
          },
        },
        {
          ...apiKeys[0]!,
          apiKey: {
            ...apiKeys[0]!.apiKey,
            id: "gateway-key-expired",
            note: "Expired key",
            expiresAt: new Date("2026-01-01T12:00:00.000Z"),
          },
        },
        {
          ...apiKeys[0]!,
          apiKey: {
            ...apiKeys[0]!.apiKey,
            id: "gateway-key-soon",
            note: "Expires in March",
            expiresAt: new Date("2099-03-01T12:00:00.000Z"),
          },
        },
        {
          ...apiKeys[0]!,
          apiKey: {
            ...apiKeys[0]!.apiKey,
            id: "gateway-key-later",
            note: "Expires in December",
            expiresAt: new Date("2099-12-19T12:00:00.000Z"),
          },
        },
      ],
    },
    ...actions,
    pagination: { ...actions.pagination, totalCount: 4 },
  },
});

export const BudgetsLoading = meta.story({
  name: "(Test) Budget shows a skeleton only for keys with a limit",
  args: {
    data: { status: "success", data: budgetApiKeys },
    ...actions,
    spend: { status: "loading" },
  },
  play: async ({ canvas }) => {
    const cells = budgetCells(canvas);
    await expect(cells[0]).toHaveTextContent("No budget");
    await expect(cells[1]!.querySelector(".bg-skeleton")).not.toBeNull();
  },
});

export const LastUsedLoading = meta.story({
  name: "(Test) Last used shows a skeleton while loading",
  args: {
    data: { status: "success", data: apiKeys },
    ...actions,
    lastUsed: { status: "loading" },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Production application")).toBeVisible();
    await expect(
      lastUsedCell(canvas).querySelector(".bg-skeleton"),
    ).not.toBeNull();
  },
});

export const LastUsedRecently = meta.story({
  name: "(Test) Last used shows relative time with the full timestamp",
  args: {
    data: {
      status: "success",
      data: [
        {
          ...apiKeys[0]!,
          lastUsedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        },
      ],
    },
    ...actions,
  },
  play: async ({ canvas }) => {
    const timestamp = lastUsedCell(canvas).querySelector("[title]")!;
    await expect(timestamp).toHaveTextContent(/^2 hours ago$/);
    await expect(timestamp.getAttribute("title")).toMatch(/\d{4}-\d{2}-\d{2}/);
  },
});

export const LastUsedNotInWindow = meta.story({
  name: "(Test) Last used reports keys without recent traffic",
  args: {
    data: { status: "success", data: apiKeys },
    ...actions,
  },
  play: async ({ canvas }) => {
    await expect(lastUsedCell(canvas)).toHaveTextContent("Not used (7d)");
  },
});

export const LastUsedUntracked = meta.story({
  name: "(Test) Last used is unavailable without gateway traffic storage",
  args: {
    data: { status: "success", data: apiKeys },
    ...actions,
    lastUsed: { status: "success", isTracked: false },
  },
  play: async ({ canvas }) => {
    await expect(lastUsedCell(canvas)).toHaveTextContent("Unavailable");
  },
});

const COLUMN_VISIBILITY_STORAGE_KEY = "gatewayApiKeysColumnVisibility";

const showMetadataColumn = () => {
  localStorage.setItem(
    COLUMN_VISIBILITY_STORAGE_KEY,
    JSON.stringify({ metadata: true }),
  );
  return () => localStorage.removeItem(COLUMN_VISIBILITY_STORAGE_KEY);
};

export const DefaultColumns = meta.story({
  name: "(Test) Created and metadata start hidden",
  args: {
    data: { status: "success", data: apiKeys },
    ...actions,
  },
  play: async ({ canvasElement }) => {
    const headers = Array.from(
      canvasElement.querySelectorAll("th"),
      (header) => header.textContent,
    );
    await expect(headers).toEqual([
      "Name",
      "User",
      "Expiration",
      "Budget",
      "Last used",
      "Models",
      "",
    ]);
  },
});

export const NameShowsKey = meta.story({
  name: "(Test) Name shows the masked key beneath, excluded from recordings",
  args: {
    data: {
      status: "success",
      data: [
        { ...apiKeys[0]!, apiKey: { ...apiKeys[0]!.apiKey, expiresAt: null } },
      ],
    },
    ...actions,
  },
  play: async ({ canvas }) => {
    const nameCell = canvas.getAllByRole("row")[1]!.querySelectorAll("td")[0]!;
    await expect(nameCell).toHaveTextContent(
      "Production applicationsk-lf-gw-...91bc",
    );
    await expect(nameCell).toHaveClass("ph-no-capture");
  },
});

export const PopulatedMetadata = meta.story({
  name: "(Test) Populated metadata excludes key data from recordings",
  beforeEach: showMetadataColumn,
  args: {
    data: { status: "success", data: apiKeys },
    ...actions,
  },
  play: async ({ canvas }) => {
    const cells = canvas.getAllByRole("row")[1]!.querySelectorAll("td");
    await expect(cells[6]).toHaveTextContent("environment: production");
    await expect(cells[6]).toHaveClass("ph-no-capture");
  },
});

export const OverflowingMetadata = meta.story({
  name: "(Test) Metadata badges collapse when the cell is narrow",
  beforeEach: showMetadataColumn,
  args: {
    data: {
      status: "success",
      data: [
        {
          ...apiKeys[0]!,
          metadata: {
            environment: "production",
            region: "eu",
            team: "platform",
            service: "gateway",
          },
        },
      ],
    },
    ...actions,
  },
  render: (args) => (
    <div className="w-[420px]">
      <GatewayApiKeysTable {...args} />
    </div>
  ),
  play: async ({ canvas }) => {
    const metadataCell = canvas
      .getAllByRole("row")[1]!
      .querySelectorAll("td")[6]!;
    await waitFor(() => {
      expect(metadataCell).toHaveTextContent(/\+\d+/);
    });
    const overflow = metadataCell.querySelector("[tabindex='0']")!;
    await userEvent.hover(overflow);
    const tooltip = await screen.findByRole("tooltip");
    await expect(tooltip.firstElementChild).toHaveClass("ph-no-capture");
  },
});

export const RestrictedModels = meta.story({
  name: "(Test) Models show the first pattern and how many more",
  args: {
    data: {
      status: "success",
      data: [
        apiKeys[0]!,
        {
          ...apiKeys[0]!,
          allowedModels: ["anthropic:*", "-*opus*"],
          apiKey: { ...apiKeys[0]!.apiKey, id: "gateway-key-restricted" },
        },
      ],
    },
    ...actions,
  },
  play: async ({ canvas }) => {
    const rows = canvas.getAllByRole("row");
    await expect(rows[1]!.querySelectorAll("td")[5]).toHaveTextContent(
      "All models",
    );
    await expect(rows[2]!.querySelectorAll("td")[5]).toHaveTextContent(
      "anthropic:*+1",
    );
  },
});

export const ManyRows = meta.story({
  args: {
    data: { status: "success", data: manyApiKeys },
    ...actions,
    pagination: {
      ...actions.pagination,
      totalCount: 75,
      state: { pageIndex: 0, pageSize: 30 },
    },
  },
});

export const Empty = meta.story({
  args: {
    data: { status: "success", data: [] },
    ...actions,
    pagination: { ...actions.pagination, totalCount: 0 },
  },
});

export const EmptyHidesSearch = meta.story({
  name: "(Test) Empty state has no search or actions",
  args: {
    data: { status: "success", data: [] },
    ...actions,
    pagination: { ...actions.pagination, totalCount: 0 },
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("searchbox")).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: "Create key" }),
    ).toBeNull();
  },
});

export const Loading = meta.story({
  args: {
    data: { status: "loading" },
    ...actions,
  },
});

export const MissingDescription = meta.story({
  name: "(Test) Missing name shows the masked key alone",
  args: {
    data: {
      status: "success",
      data: [
        {
          ...apiKeys[0]!,
          apiKey: { ...apiKeys[0]!.apiKey, note: "", expiresAt: null },
        },
      ],
    },
    ...actions,
  },
  play: async ({ canvas }) => {
    const row = canvas.getAllByRole("row")[1]!;
    await expect(row.querySelectorAll("td")[0]).toHaveTextContent(
      /^\s*sk-lf-gw-\.\.\.91bc\s*$/,
    );
  },
});

export const NextPage = meta.story({
  name: "(Test) Next page",
  args: {
    data: { status: "success", data: apiKeys },
    ...actions,
    pagination: { ...actions.pagination, totalCount: 25 },
  },
  play: async ({ canvas }) => {
    onPageChange.mockClear();
    await userEvent.click(
      canvas.getByRole("button", { name: "Go to next page" }),
    );
    await expect(onPageChange).toHaveBeenCalledWith({
      pageIndex: 1,
      pageSize: 10,
    });
  },
});

/** memberUserId is the bound user of the index-th fixture key; every fifth key is a service-account key */
function memberUserId(index: number) {
  if (index % 5 === 0) return null;
  return `member-${index + 1}`;
}
