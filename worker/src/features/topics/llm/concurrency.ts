/**
 * Per-project semaphore bounding how many Topics LLM calls run at once.
 * Self-hosted inference servers (llama.cpp, vLLM, Ollama) often serve one or a
 * few sequences at a time; without a cap, a snapshot seeds hundreds of trace
 * jobs whose requests queue up server-side until they hit the LLM timeout.
 *
 * The limit is read on every call, so changing the project's
 * `maxConcurrentLlmCalls` applies without a worker restart. `weight` lets a
 * batched call reserve several permits (one per in-flight HTTP request).
 */
type Slot = { inFlight: number; waiters: (() => void)[] };

const slots = new Map<string, Slot>();
const MAX_KEYS = 10_000;

export async function withProjectLlmSlot<T>(
  projectId: string,
  limit: number | null | undefined,
  fn: () => Promise<T>,
  weight = 1,
): Promise<T> {
  if (limit == null || limit <= 0) return fn();
  const needed = Math.max(1, Math.min(weight, limit));
  let slot = slots.get(projectId);
  if (!slot) {
    if (slots.size >= MAX_KEYS) {
      // Evict only idle slots; in-flight accounting must never be dropped.
      for (const [key, candidate] of slots) {
        if (candidate.inFlight === 0 && candidate.waiters.length === 0) {
          slots.delete(key);
          break;
        }
      }
    }
    slot = { inFlight: 0, waiters: [] };
    slots.set(projectId, slot);
  }
  while (slot.inFlight + needed > limit) {
    await new Promise<void>((resolve) => slot!.waiters.push(resolve));
  }
  slot.inFlight += needed;
  try {
    return await fn();
  } finally {
    slot.inFlight -= needed;
    // Wake every waiter, not just one: a weighted call can free several
    // permits at once, and each woken waiter re-checks whether it fits.
    // Waiters that still do not fit simply re-queue themselves.
    const woken = slot.waiters.splice(0);
    for (const wake of woken) wake();
  }
}
