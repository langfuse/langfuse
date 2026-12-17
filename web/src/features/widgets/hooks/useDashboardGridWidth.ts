import { useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

const SETTLE_MS = 200;
const LARGE_WIDTH_JUMP_PX = 24;
// A recent flip no wider than this is a scrollbar. A sidebar toggle is wider,
// and must still publish when it returns to a width seen in the last second.
const SCROLLBAR_FLIP_MAX_PX = 48;
const WIDTH_HYSTERESIS_MS = 1000;
// Floor so tiles stay usable on a narrow screen. Below it, chart and table
// content no longer fits and the tile scrolls internally.
const MIN_ROW_HEIGHT = 58;
const ROW_HEIGHT_BEFORE_MEASURE = 150;

type WidthPhase = "quiet" | "pending";

type WidthMemory = {
  phase: WidthPhase;
  committed: number | null;
  recent: ReadonlyArray<{ width: number; at: number }>;
};

type WidthDecision = {
  memory: WidthMemory;
  publish: number | null;
  /** Large jumps update layout before paint. Trailing updates do not. */
  sync: boolean;
  armTimer: boolean;
};

function initialWidthMemory(): WidthMemory {
  return { phase: "quiet", committed: null, recent: [] };
}

function withinWindow(at: number, seenAt: number): boolean {
  return at - seenAt <= WIDTH_HYSTERESIS_MS;
}

function remember(
  memory: WidthMemory,
  width: number,
  at: number,
  phase: WidthPhase,
): WidthMemory {
  const recent = memory.recent.filter(
    (entry) => entry.width !== width && withinWindow(at, entry.at),
  );
  return {
    phase,
    committed: width,
    recent: [...recent, { width, at }],
  };
}

function isRecentWidth(
  memory: WidthMemory,
  sample: number,
  at: number,
): boolean {
  return memory.recent.some(
    (entry) => entry.width === sample && withinWindow(at, entry.at),
  );
}

/** A flip back to a width we just left keeps the narrower one, so a scrollbar cannot toggle itself. */
function settleNarrower(
  memory: WidthMemory,
  sample: number,
  at: number,
): WidthDecision {
  const narrower = Math.min(sample, memory.committed ?? sample);
  if (narrower === memory.committed) {
    return {
      memory: { ...memory, phase: "quiet" },
      publish: null,
      sync: false,
      armTimer: false,
    };
  }
  return {
    memory: remember(memory, narrower, at, "quiet"),
    publish: narrower,
    sync: false,
    armTimer: false,
  };
}

/**
 * A recent scrollbar-sized flip keeps the narrower width. A larger jump,
 * including a return to a wider sidebar width, publishes immediately.
 * Anything smaller waits for the trailing settle.
 */
function reduceWidthSample(
  memory: WidthMemory,
  sample: number,
  at: number,
): WidthDecision {
  if (sample <= 0 || sample === memory.committed) {
    return { memory, publish: null, sync: false, armTimer: false };
  }

  const jump =
    memory.committed == null
      ? Number.POSITIVE_INFINITY
      : Math.abs(sample - memory.committed);
  if (isRecentWidth(memory, sample, at) && jump <= SCROLLBAR_FLIP_MAX_PX)
    return settleNarrower(memory, sample, at);

  if (jump >= LARGE_WIDTH_JUMP_PX) {
    return {
      memory: remember(memory, sample, at, "pending"),
      publish: sample,
      sync: true,
      armTimer: true,
    };
  }

  return {
    memory: { ...memory, phase: "pending" },
    publish: null,
    sync: false,
    armTimer: true,
  };
}

/** Trailing width once samples have gone quiet. */
function reduceWidthSettle(
  memory: WidthMemory,
  sample: number,
  at: number,
): WidthDecision {
  if (sample <= 0 || sample === memory.committed) {
    return {
      memory: { ...memory, phase: "quiet" },
      publish: null,
      sync: false,
      armTimer: false,
    };
  }

  const jump = Math.abs(sample - (memory.committed ?? sample));
  if (isRecentWidth(memory, sample, at) && jump <= SCROLLBAR_FLIP_MAX_PX)
    return settleNarrower(memory, sample, at);

  return {
    memory: remember(memory, sample, at, "quiet"),
    publish: sample,
    sync: false,
    armTimer: false,
  };
}

function rowHeightFor(width: number | null): number {
  if (width === null) return ROW_HEIGHT_BEFORE_MEASURE;
  return Math.max(MIN_ROW_HEIGHT, ((width / 12) * 9) / 16);
}

/**
 * Content width for the dashboard grid. Large jumps publish before paint so a
 * sidebar toggle snaps. Scrollbar-sized changes wait out the trailing timer,
 * and a flip back to a recent width keeps the narrower one.
 */
export function useDashboardGridWidth(): {
  ref: (element: HTMLDivElement | null) => void;
  width: number | null;
  rowHeight: number;
} {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    if (!element) return;

    let memory = initialWidthMemory();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const publish = (next: number, sync: boolean) => {
      const apply = () => setWidth(next);
      if (sync) flushSync(apply);
      else apply();
    };

    const applyDecision = (decision: WidthDecision, allowSync: boolean) => {
      memory = decision.memory;
      if (decision.publish !== null) {
        publish(decision.publish, allowSync && decision.sync);
      }
      clearTimeout(timer);
      timer = undefined;
      if (!decision.armTimer) return;
      timer = setTimeout(() => {
        applyDecision(
          reduceWidthSettle(
            memory,
            Math.round(element.clientWidth),
            Date.now(),
          ),
          false,
        );
      }, SETTLE_MS);
    };

    const onSample = (allowSync: boolean) => {
      applyDecision(
        reduceWidthSample(memory, Math.round(element.clientWidth), Date.now()),
        allowSync,
      );
    };

    onSample(false);
    const observer = new ResizeObserver(() => onSample(true));
    observer.observe(element);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [element]);

  return { ref: setElement, width, rowHeight: rowHeightFor(width) };
}
