import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { type ViewBlock } from "@/src/features/views/definition/schema";
import { type Cell } from "@/src/features/views/data/table";
import { useViewRuntime } from "@/src/features/views/runtime";
import { BlockFrame, nodeStatus } from "@/src/features/views/blocks/BlockFrame";
import { formatCell } from "@/src/features/views/blocks/format";

type CardsConfig = Extract<ViewBlock, { kind: "cards" }>;

const CARD_CLASS =
  "bg-card flex w-full min-w-0 flex-col rounded-lg border p-4 text-left";

function CardBody({
  block,
  row,
  title,
}: {
  block: CardsConfig;
  row: Record<string, Cell>;
  title: string;
}) {
  return (
    <>
      <span className="truncate text-sm font-bold" title={title}>
        {title}
      </span>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
        {block.stats.map((stat) => {
          const value = formatCell(row[stat.column], stat.unit);
          return (
            <div key={stat.column} className="min-w-0">
              <dt
                className="text-muted-foreground truncate text-xs"
                title={stat.label}
              >
                {stat.label}
              </dt>
              <dd className="truncate text-sm tabular-nums" title={value}>
                {value}
              </dd>
            </div>
          );
        })}
      </dl>
    </>
  );
}

export function CardsBlock({
  block,
  actions,
}: {
  block: CardsConfig;
  actions?: DataCardActions;
}) {
  const { nodes, open } = useViewRuntime();
  const node = nodes.get(block.input);
  const status = nodeStatus(node);
  return (
    <BlockFrame title={block.title} actions={actions}>
      {status || !node ? (
        <BlockFrame.Status {...(status ?? { status: "missing" })} />
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {node.table.rows.map((row, index) => {
            const title = String(row[block.titleColumn] ?? "—");
            const link = block.link;
            return (
              <li key={`${title}-${index}`} className="min-w-0">
                {link ? (
                  <button
                    type="button"
                    className={`${CARD_CLASS} hover:bg-muted/50 focus-visible:ring-ring transition-colors focus-visible:ring-2 focus-visible:outline-none`}
                    onClick={() => open(link, row)}
                  >
                    <CardBody block={block} row={row} title={title} />
                  </button>
                ) : (
                  <div className={CARD_CLASS}>
                    <CardBody block={block} row={row} title={title} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </BlockFrame>
  );
}
