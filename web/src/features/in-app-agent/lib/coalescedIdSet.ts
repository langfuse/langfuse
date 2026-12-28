/**
 * Mutable id set that notifies listeners on a macrotask so a burst of
 * mutations (AG-UI apply uses concatMap(async), one microtask per event)
 * becomes a single React update. queueMicrotask is not enough: each event
 * would still flush before the next.
 *
 * Cleanup only cancels the pending timer. Mutations stay allowed so a
 * StrictMode fake unmount/remount can re-arm and keep using the same instance.
 */
export class CoalescedIdSet {
  private readonly ids = new Set<string>();
  private flushScheduled = false;
  private pending = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly onFlush: (ids: ReadonlySet<string>) => void) {}

  set(id: string, present: boolean): void {
    if (this.ids.has(id) === present) {
      return;
    }
    if (present) {
      this.ids.add(id);
    } else {
      this.ids.delete(id);
    }
    this.pending = true;
    this.scheduleFlush();
  }

  clear(): void {
    if (this.ids.size === 0) {
      return;
    }
    this.ids.clear();
    this.pending = true;
    this.scheduleFlush();
  }

  cancelPendingFlush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.flushScheduled = false;
  }

  resume(): void {
    if (this.pending) {
      this.scheduleFlush();
    }
  }

  private scheduleFlush(): void {
    if (this.flushScheduled) {
      return;
    }
    this.flushScheduled = true;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flushScheduled = false;
      this.pending = false;
      this.onFlush(new Set(this.ids));
    }, 0);
  }
}

export function equalIdSets(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): boolean {
  if (left.size !== right.size) {
    return false;
  }
  for (const value of left) {
    if (!right.has(value)) {
      return false;
    }
  }
  return true;
}
