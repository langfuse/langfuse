/**
 * Per-project semaphore bounding how many Topics LLM calls run at once.
 * Self-hosted inference servers (llama.cpp, vLLM, Ollama) often serve one or a
 * few sequences at a time; without a cap, a snapshot seeds hundreds of trace
 * jobs whose requests queue up server-side until they hit the LLM timeout.
 */
type Slot = { available: number; waiters: (() => void)[] };

const slots = new Map<string, Slot>();
const MAX_KEYS = 10_000;

export async function withProjectLlmSlot<T>(
  projectId: string,
  limit: number | null | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  if (limit == null || limit <= 0) return fn();
  if (slots.size >= MAX_KEYS && !slots.has(projectId)) {
    // Same eviction policy as the other Topics caches: drop everything stale.
    slots.clear();
  }
  let slot = slots.get(projectId);
  if (!slot) {
    slot = { available: limit, waiters: [] };
    slots.set(projectId, slot);
  }
  if (slot.available <= 0) {
    await new Promise<void>((resolve) => slot!.waiters.push(resolve));
  }
  slot.available -= 1;
  try {
    return await fn();
  } finally {
    slot.available += 1;
    const next = slot.waiters.shift();
    if (next) next();
  }
}
