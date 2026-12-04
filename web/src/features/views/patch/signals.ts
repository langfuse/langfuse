export type Signal =
  | { t: "boolean"; v: boolean }
  | { t: "string"; v: string }
  | { t: "number"; v: number | null }
  | { t: "list"; v: string[] }
  | {
      t: "table";
      columns: string[];
      rows: Array<Record<string, string | number | null>>;
    }
  | { t: "series"; points: Array<{ t: string; v: number }> };

export type PortType =
  "boolean" | "string" | "number" | "list" | "table" | "series" | "any";

export function signalMatches(port: PortType, signal: Signal): boolean {
  if (port === "any") return true;
  return signal.t === port;
}

export function asNumber(signal: Signal | undefined): number | null {
  if (!signal) return 0;
  if (signal.t === "number") return signal.v;
  return null;
}

export function asString(signal: Signal | undefined): string {
  if (!signal) return "";
  if (signal.t === "string") return signal.v;
  if (signal.t === "number") return signal.v === null ? "" : String(signal.v);
  if (signal.t === "boolean") return signal.v ? "true" : "false";
  return "";
}

export function asBoolean(signal: Signal | undefined): boolean {
  if (!signal) return false;
  if (signal.t === "boolean") return signal.v;
  return false;
}

export function asList(signal: Signal | undefined): string[] {
  if (!signal || signal.t !== "list") return [];
  return signal.v;
}
