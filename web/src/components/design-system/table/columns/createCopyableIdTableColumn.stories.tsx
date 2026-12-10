import preview from "@/.storybook/preview";

import {
  Table,
  type AsyncTableData,
} from "@/src/components/design-system/table/Table";
import { createCopyableIdTableColumn } from "./createCopyableIdTableColumn";

type Row = {
  id: string | null;
  namespace?: string;
};

function CopyableIdTableColumnStory({
  data,
  emptyValue,
}: {
  data: AsyncTableData<Row[]>;
  emptyValue?: string;
}) {
  const columns = [
    createCopyableIdTableColumn<Row>({
      accessorKey: "id",
      header: "Identifier",
      size: 260,
      emptyValue,
    }),
    createCopyableIdTableColumn<Row>({
      id: "namespacedId",
      accessorFn: (row) => row.id,
      header: "Namespaced copy value",
      size: 260,
      emptyValue,
      copyLabel: "Copy model ID",
      getCopyValue: (id, { row }) =>
        row.original.namespace ? `${row.original.namespace}:${id}` : id,
    }),
  ];

  return (
    <Table tableName="copyable-id-column-story" columns={columns} data={data} />
  );
}

const meta = preview.meta({
  component: CopyableIdTableColumnStory,
  parameters: {
    layout: "fullscreen",
  },
});

export const Default = meta.story({
  args: {
    data: {
      status: "success",
      data: [
        { id: "route:coding-v2" },
        { id: "gpt-5", namespace: "openai" },
        {
          id: "route:very-long-virtual-model-identifier-that-truncates-cleanly-before-copy-button",
        },
      ],
    },
  },
});

export const EmptyValue = meta.story({
  name: "Empty Value",
  args: {
    data: {
      status: "success",
      data: [{ id: null }],
    },
  },
});

export const EmptyPlaceholder = meta.story({
  name: "Empty Placeholder",
  args: {
    emptyValue: "—",
    data: {
      status: "success",
      data: [{ id: null }],
    },
  },
});

export const Loading = meta.story({
  args: {
    data: {
      status: "loading",
    },
  },
});
