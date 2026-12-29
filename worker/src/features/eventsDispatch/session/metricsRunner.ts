import { PeriodicRunner } from "../../../utils/PeriodicRunner";
import { collectMapMemory } from "../readiness";
import { isSessionDispatchEnabled } from "./config";
import { sessionMaps } from "./recording";

const METRIC_PREFIX = "langfuse.session_dispatch";

/** Memory of the session maps; `events-dispatch-queue` depth is reported with the trace dispatch metrics. */
export class SessionDispatchMetricsRunner extends PeriodicRunner {
  constructor() {
    super("session_dispatch_metrics");
  }

  protected get name(): string {
    return "session-dispatch-metrics";
  }

  protected get defaultIntervalMs(): number {
    return 60_000;
  }

  protected async execute(): Promise<void> {
    if (!isSessionDispatchEnabled()) return;
    await collectMapMemory(
      sessionMaps,
      METRIC_PREFIX,
      "Session dispatch metrics require Redis",
    );
  }
}
