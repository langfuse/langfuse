import { ScoreTag } from "@/src/components/ScoreTag";
import { ArrowRightIcon } from "@langfuse/icons";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { DataCardActionBar } from "@/src/components/design-system/DataCardActionBar/DataCardActionBar";
import { type ViewBlock } from "@/src/features/views/definition/schema";
import { useViewRuntime } from "@/src/features/views/runtime";
import { BlockFrame, nodeStatus } from "@/src/features/views/blocks/BlockFrame";
import { formatCell, readScoreLevel } from "@/src/features/views/blocks/format";
import { CardSummary } from "@/src/features/views/blocks/CardSummary.pure";

type CardsConfig = Extract<ViewBlock, { kind: "cards" }>;

const CARD_CLASS =
  "bg-background w-full min-w-0 rounded-md border p-3 text-left";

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
    <section
      aria-label={block.title || "Cards"}
      className="group @container flex h-full min-h-0 flex-col gap-2"
    >
      {block.title || actions ? (
        <div className="flex min-w-0 items-center justify-between gap-2">
          <h2 className="truncate text-sm font-bold" title={block.title}>
            {block.title}
          </h2>
          {actions ? <DataCardActionBar noCapture actions={actions} /> : null}
        </div>
      ) : null}
      {status || !node ? (
        <BlockFrame.Status {...(status ?? { status: "missing" })} />
      ) : (
        <ul className="grid min-h-0 grid-cols-1 gap-3 overflow-auto @sm:grid-cols-2 @3xl:grid-cols-3">
          {node.table.rows.map((row, index) => {
            const title = String(row[block.titleColumn] ?? "—");
            const link = block.link;
            const scoreLevel = block.scoreLevelColumn
              ? readScoreLevel(row[block.scoreLevelColumn])
              : undefined;
            const summary = (
              <CardSummary
                title={title}
                stats={block.stats.map((stat) => ({
                  label: stat.label,
                  value: formatCell(row[stat.column], stat.unit),
                }))}
              >
                <span className="flex shrink-0 items-center gap-2">
                  {scoreLevel ? <ScoreTag level={scoreLevel} /> : null}
                  {link ? (
                    <ArrowRightIcon size="base" color="tertiary" aria-hidden />
                  ) : null}
                </span>
              </CardSummary>
            );
            return (
              <li key={`${title}-${index}`} className="min-w-0">
                {link ? (
                  <button
                    type="button"
                    className={`${CARD_CLASS} hover:bg-muted/50 focus-visible:ring-ring transition-colors focus-visible:ring-2 focus-visible:outline-none`}
                    onClick={() => open(link, row)}
                  >
                    {summary}
                  </button>
                ) : (
                  <div className={CARD_CLASS}>{summary}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
