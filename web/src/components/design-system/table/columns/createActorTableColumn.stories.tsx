import preview from "../../../../../.storybook/preview";

import { Table } from "@/src/components/design-system/table/Table";
import { createActorTableColumn } from "./createActorTableColumn";

const rows = [
  {
    actor: {
      type: "USER" as const,
      body: {
        id: "user-1",
        name: "Ada Lovelace",
        email: "ada@example.com",
        image: null,
      },
    },
  },
  {
    actor: {
      type: "API_KEY" as const,
      body: { id: "api-key-1", publicKey: "pk-example" },
    },
  },
  { actor: null },
];

type Row = (typeof rows)[number];

function ActorTableColumnStory({ variant }: { variant: "avatar" | "text" }) {
  return (
    <Table
      tableName="Actors"
      columns={[
        createActorTableColumn<Row>({
          accessorKey: "actor",
          header: "Actor",
          variant,
        }),
      ]}
      data={{ status: "success", data: rows }}
    />
  );
}

const meta = preview.meta({ component: ActorTableColumnStory });

export const Avatar = meta.story({ args: { variant: "avatar" } });
export const Text = meta.story({ args: { variant: "text" } });
