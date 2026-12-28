/**
 * Mutable id set that notifies listeners on a macrotask so a burst of
 * mutations (AG-UI apply uses concatMap(async), one microtask per event)
 * becomes a single React update. queueMicrotask is not enough: each event
 * would still flush before the next.
 */
export class CoalescedIdSet {
  private readonly ids = new Set<string>();
  private flushScheduled = false;
  private disposed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly onFlush: (ids: ReadonlySet<string>) => void) {}

  get isDisposed(): boolean {
    return this.disposed;
  }

  set(id: string, present: boolean): void {
    if (this.disposed) {
      return;
    }
    if (this.ids.has(id) === present) {
      return;
    }
    if (present) {
      this.ids.add(id);
    } else {
      this.ids.delete(id);
    }
    this.scheduleFlush();
  }

  clear(): void {
    if (this.disposed || this.ids.size === 0) {
      return;
    }
    this.ids.clear();
    this.scheduleFlush();
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.flushScheduled = false;
  }

  private scheduleFlush(): void {
    if (this.flushScheduled) {
      return;
    }
    this.flushScheduled = true;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flushScheduled = false;
      if (this.disposed) {
        return;
      }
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
