import { fn } from "storybook/test";

import preview from "../../../.storybook/preview";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { TableCard } from "./TableCard";

type Member = { id: string; name: string };

const meta = preview.meta({ component: TableCard<Member> });

const members: Member[] = [
  { id: "1", name: "Ada Andersen" },
  { id: "2", name: "Ben Hoffmann" },
  { id: "3", name: "Chloe Okafor" },
];

const columns = [
  createTextTableColumn<Member>({
    accessorFn: (row) => row.name,
    id: "name",
    header: "Name",
  }),
];

const pagination = {
  mode: "offset" as const,
  totalCount: 25,
  state: { pageIndex: 0, pageSize: 3 },
  onChange: fn(),
};

export const Default = meta.story({
  args: {
    tableName: "members",
    columns,
    data: { status: "success", data: members },
    pagination,
  },
});
