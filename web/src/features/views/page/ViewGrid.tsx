import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Responsive } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";
import { cn } from "@/src/utils/tailwind";
import { useDashboardGridWidth } from "@/src/features/widgets/hooks/useDashboardGridWidth";
import { dashboardGridCompactType } from "@/src/features/widgets/dashboardGridContentHeight";
import { type ViewBlock } from "@/src/features/views/definition/schema";

const GRID_GAP = 12;

type GridItem = { i: string; x: number; y: number; w: number; h: number };

function useIsSmallScreen() {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 1023.98px)");
    const sync = () => setMatches(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return matches;
}

/** Content-sized blocks report their rendered height so the grid can fit them. */
function MeasuredContent({
  id,
  onHeight,
  children,
}: {
  id: string;
  onHeight: (id: string, height: number | null) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(() => onHeight(id, node.offsetHeight));
    observer.observe(node);
    return () => {
      observer.disconnect();
      onHeight(id, null);
    };
  }, [id, onHeight]);
  return <div ref={ref}>{children}</div>;
}

function isContentSized(block: ViewBlock) {
  return (
    (block.kind === "markdown" ||
      block.kind === "cards" ||
      block.kind === "filter") &&
    block.layout.w === 12
  );
}

/** The dashboard grid, over view blocks instead of saved widgets. */
export function ViewGrid({
  blocks,
  editable,
  selectedId,
  onLayoutChange,
  renderBlock,
}: {
  blocks: ViewBlock[];
  editable: boolean;
  selectedId?: string | null;
  onLayoutChange?: (blocks: ViewBlock[]) => void;
  renderBlock: (block: ViewBlock) => ReactNode;
}) {
  const [heights, setHeights] = useState<Record<string, number>>({});
  const handleHeight = useCallback((id: string, height: number | null) => {
    setHeights((current) => {
      if (height === null) {
        if (!(id in current)) return current;
        const next = { ...current };
        delete next[id];
        return next;
      }
      return current[id] === height ? current : { ...current, [id]: height };
    });
  }, []);
  const { ref, width, rowHeight } = useDashboardGridWidth();
  const isSmallScreen = useIsSmallScreen();

  const measuredRows = (block: ViewBlock) => {
    const height = heights[block.id];
    return isContentSized(block) && height
      ? (height + GRID_GAP) / (rowHeight + GRID_GAP)
      : null;
  };

  const layout = blocks.map((block) => {
    const rows = measuredRows(block);
    return {
      i: block.id,
      x: block.layout.x,
      y: block.layout.y,
      w: block.layout.w,
      h: rows ?? block.layout.h,
      minW: 2,
      minH: rows ? 0 : 2,
      isResizable: editable && rows === null,
      isDraggable: editable && !isSmallScreen,
    };
  });

  const handleChange = (next: GridItem[]) => {
    if (!editable || isSmallScreen || !onLayoutChange || next.length === 0)
      return;
    onLayoutChange(
      blocks.map((block) => {
        const item = next.find((candidate) => candidate.i === block.id);
        if (!item) return block;
        return {
          ...block,
          layout: {
            x: item.x,
            y: Math.max(0, Math.round(item.y)),
            w: item.w,
            h:
              measuredRows(block) !== null
                ? block.layout.h
                : Math.max(2, Math.round(item.h)),
          },
        };
      }),
    );
  };

  const tile = (block: ViewBlock) => {
    const content = renderBlock(block);
    return isContentSized(block) ? (
      <MeasuredContent id={block.id} onHeight={handleHeight}>
        {content}
      </MeasuredContent>
    ) : (
      content
    );
  };

  const selectedClass = (block: ViewBlock) =>
    cn(
      "rounded-lg",
      selectedId === block.id &&
        "ring-primary ring-2 ring-offset-2 ring-offset-transparent",
    );

  if (isSmallScreen) {
    return (
      <div className="flex w-full flex-col gap-3">
        {blocks
          .slice()
          .sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x)
          .map((block) => (
            <div
              key={block.id}
              className={selectedClass(block)}
              style={{ height: isContentSized(block) ? "auto" : "360px" }}
            >
              {tile(block)}
            </div>
          ))}
      </div>
    );
  }

  return (
    <div ref={ref} className="w-full min-w-0">
      {width !== null && (
        <Responsive
          className="layout"
          width={width}
          layouts={{ lg: layout }}
          cols={{ lg: 12, md: 12, sm: 12, xs: 12, xxs: 12 }}
          margin={[GRID_GAP, GRID_GAP]}
          containerPadding={[0, 0]}
          rowHeight={rowHeight}
          isDraggable={editable}
          isResizable={editable}
          compactType={dashboardGridCompactType}
          onDragStop={handleChange}
          onResizeStop={handleChange}
          draggableHandle=".drag-handle"
          useCSSTransforms
        >
          {blocks.map((block) => (
            <div
              key={block.id}
              data-block-id={block.id}
              className={cn("max-h-full max-w-full", selectedClass(block))}
            >
              {tile(block)}
            </div>
          ))}
        </Responsive>
      )}
    </div>
  );
}
