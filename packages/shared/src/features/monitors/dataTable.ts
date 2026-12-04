import type { MonitorView } from "./types";

/**
 * monitorDataTable names the table an alert's data link opens for a monitor
 * view, or undefined for billable units, which come from the billing ledger
 * that no table lists.
 */
export function monitorDataTable(
  view: MonitorView,
): "observations" | "scores" | undefined {
  switch (view) {
    case "observations":
      return "observations";
    case "scores-numeric":
    case "scores-boolean":
    case "scores-categorical":
      return "scores";
    case "billable-units":
      return undefined;
  }
}
