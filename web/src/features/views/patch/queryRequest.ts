import type { Signal } from "./signals";
import type { metricMeasures } from "./registry";

type Measure = (typeof metricMeasures)[number];

export type QueryRequest =
  | { op: "metadataValues"; key: string; rangeDays: number }
  | {
      op: "metrics";
      measure: Measure;
      aggregation: "count" | "avg" | "uniq";
      rangeDays: number;
      timeSeries: boolean;
      granularity: "hour" | "day" | "week";
      metadataKey: string;
      filterValue: string;
      column: "" | "level" | "type" | "name";
      columnValue: string;
      dimension: "" | "name" | "type" | "level" | "userId";
    };

export type ResolvedQuery =
  | { ok: true; signal: Signal }
  | { ok: false; message: string };

export function queryRequestKey(request: QueryRequest) {
  return JSON.stringify(request);
}
