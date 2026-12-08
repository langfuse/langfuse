import { useLayoutEffect, type RefObject } from "react";

export function SessionTimelineInitialSelection({
  traceId,
  index,
  onSelect,
  consumedTraceIds,
}: {
  traceId: string;
  index: number;
  onSelect: (index: number) => void;
  consumedTraceIds: RefObject<Set<string>>;
}) {
  useLayoutEffect(() => {
    const consumed = consumedTraceIds.current;
    if (!consumed || consumed.has(traceId)) return;
    consumed.add(traceId);
    onSelect(index);
  }, [consumedTraceIds, index, onSelect, traceId]);
  return <span hidden />;
}
