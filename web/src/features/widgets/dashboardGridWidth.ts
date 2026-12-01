export const LARGE_WIDTH_JUMP_PX = 24;
export const WIDTH_HYSTERESIS_MS = 1000;

export type WidthPhase = "quiet" | "pending";

export type WidthMemory = {
  phase: WidthPhase;
  committed: number | null;
  recent: ReadonlyArray<{ width: number; at: number }>;
};

export type WidthDecision = {
  memory: WidthMemory;
  publish: number | null;
  /** Large jumps update layout before paint. Trailing updates do not. */
  sync: boolean;
  armTimer: boolean;
};

export function initialWidthMemory(): WidthMemory {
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
 * Publish a jump that is clearly larger than a scrollbar immediately.
 * Smaller changes wait for `reduceWidthSettle`.
 */
export function reduceWidthSample(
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
  if (jump >= LARGE_WIDTH_JUMP_PX) {
    return {
      memory: remember(memory, sample, at, "pending"),
      publish: sample,
      sync: true,
      armTimer: true,
    };
  }

  if (isRecentWidth(memory, sample, at))
    return settleNarrower(memory, sample, at);

  return {
    memory: { ...memory, phase: "pending" },
    publish: null,
    sync: false,
    armTimer: true,
  };
}

/** Trailing width once samples have gone quiet. */
export function reduceWidthSettle(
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

  if (isRecentWidth(memory, sample, at))
    return settleNarrower(memory, sample, at);

  return {
    memory: remember(memory, sample, at, "quiet"),
    publish: sample,
    sync: false,
    armTimer: false,
  };
}
