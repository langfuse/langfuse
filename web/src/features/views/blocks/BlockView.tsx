import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { type ViewBlock } from "@/src/features/views/definition/schema";
import { ChartBlock } from "@/src/features/views/blocks/ChartBlock";
import { MarkdownBlock } from "@/src/features/views/blocks/MarkdownBlock";
import { CardsBlock } from "@/src/features/views/blocks/CardsBlock";
import { TableBlock } from "@/src/features/views/blocks/TableBlock";
import { EventsTableBlock } from "@/src/features/views/blocks/EventsTableBlock";
import { FilterBlock } from "@/src/features/views/blocks/FilterBlock";
import { TraceBlock } from "@/src/features/views/blocks/TraceBlock";

export function BlockView({
  block,
  actions,
}: {
  block: ViewBlock;
  actions?: DataCardActions;
}) {
  switch (block.kind) {
    case "filter":
      return <FilterBlock block={block} actions={actions} />;
    case "chart":
      return <ChartBlock block={block} actions={actions} />;
    case "markdown":
      return <MarkdownBlock block={block} actions={actions} />;
    case "cards":
      return <CardsBlock block={block} actions={actions} />;
    case "table":
      return <TableBlock block={block} actions={actions} />;
    case "eventsTable":
      return <EventsTableBlock block={block} actions={actions} />;
    case "trace":
      return <TraceBlock block={block} actions={actions} />;
  }
}
