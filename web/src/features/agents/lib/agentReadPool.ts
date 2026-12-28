/** Limits concurrent requests; aborted queued work never starts. */
export function agentReadPool() {
  let active = 0;
  const queue: Array<() => void> = [];
  const drain = () => {
    while (active < 2 && queue.length > 0) {
      active++;
      queue.shift()!();
    }
  };
  return async <T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> => {
    await new Promise<void>((resolve) => {
      queue.push(resolve);
      drain();
    });
    try {
      if (signal.aborted)
        throw new DOMException("Agent read canceled", "AbortError");
      return await work();
    } finally {
      active--;
      drain();
    }
  };
}
