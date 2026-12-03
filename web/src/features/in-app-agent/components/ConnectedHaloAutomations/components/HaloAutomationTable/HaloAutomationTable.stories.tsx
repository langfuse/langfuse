import { type ComponentProps } from "react";
import { fn } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { type HaloAutomation } from "../../types";
import { HaloAutomationTable } from "./HaloAutomationTable";

const date = new Date("2026-12-01T09:00:00Z");
const active: HaloAutomation = {
  id: "daily-summary",
  projectId: "storybook-project",
  creatorId: "storybook-user",
  name: "Daily trace summary",
  instruction: "Summarize yesterday’s trace errors.",
  triggers: ["0 9 * * *"],
  timeZone: "Europe/Berlin",
  capabilities: [],
  maxDurationSeconds: 600,
  evaluatedThrough: date,
  pausedAt: null,
  deletedAt: null,
  createdAt: date,
  updatedAt: date,
  runs: [{ status: "SUCCEEDED", reason: null }],
  runCount7d: 7,
  runCount30d: 28,
};

const defaultArgs: ComponentProps<typeof HaloAutomationTable> = {
  data: { status: "success", data: [] },
  getDetailHref: (id) => `#${id}`,
  isActionPending: false,
  onAction: fn(),
  onDelete: fn(),
  toolbarActions: [
    {
      id: "create",
      label: "Create Halo automation",
      hasAccess: true,
      onClick: fn(),
    },
  ],
};

const meta = preview.meta({
  component: HaloAutomationTable,
});

export default meta;

export const WithAutomations = meta.story({
  args: {
    ...defaultArgs,
    data: {
      status: "success",
      data: [
        active,
        {
          ...active,
          id: "weekly-review",
          name: "Weekly latency review",
          instruction: "Review slow traces on weekdays.",
          triggers: ["30 10 * * 1,2,3,4,5"],
          pausedAt: date,
          runs: [],
        },
        {
          ...active,
          id: "old-report",
          name: "Ingestion failure report",
          instruction: "Report ingestion failures.",
          deletedAt: date,
          runs: [],
        },
      ],
    },
  },
});

export const Empty = meta.story({ args: defaultArgs });
export const Loading = meta.story({
  args: { ...defaultArgs, data: { status: "loading" } },
});
