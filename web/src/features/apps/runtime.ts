import { z } from "zod/v4";
import { APP_PROTOCOL } from "./contracts";

const APP_MESSAGE_MAX_CHARS = 65_536;
export const appRequestSchema = z
  .object({
    protocol: z.literal(APP_PROTOCOL),
    type: z.literal("request"),
    channelId: z.string().min(1).max(100),
    requestId: z.string().regex(/^[a-zA-Z0-9_.-]{1,100}$/),
    method: z.string().min(1).max(100),
    params: z.unknown(),
  })
  .strict();
export const locationParamsSchema = z
  .object({
    search: z.string().max(4096),
    history: z.enum(["push", "replace"]),
  })
  .strict();
export const emptyParamsSchema = z.object({}).strict();
export const projectCallResponseSchema = z
  .object({
    result: z
      .object({ id: z.string().max(200), name: z.string().max(1000) })
      .strict(),
    requestId: z.uuid(),
  })
  .strict();

export function isAppMessage(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  try {
    return (
      "protocol" in value &&
      value.protocol === APP_PROTOCOL &&
      JSON.stringify(value).length <= APP_MESSAGE_MAX_CHARS
    );
  } catch {
    return false;
  }
}

export function readAppSearch(search: string): string {
  const result = new URLSearchParams();
  for (const [key, value] of new URLSearchParams(search)) {
    if (key.startsWith("app_") && key.length > 4)
      result.append(key.slice(4), value);
  }
  const encoded = result.toString();
  return encoded ? `?${encoded}` : "";
}

/** Replaces only app-owned query parameters; it cannot select a route or origin. */
export function writeAppSearch(
  currentSearch: string,
  appSearch: string,
): string {
  if (
    appSearch.length > 4096 ||
    (appSearch !== "" && !appSearch.startsWith("?")) ||
    appSearch.includes("#")
  )
    throw new Error("Invalid app search");
  const next = new URLSearchParams(currentSearch);
  for (const key of Array.from(next.keys()))
    if (key.startsWith("app_")) next.delete(key);
  const input = new URLSearchParams(appSearch);
  if (Array.from(input).length > 64) throw new Error("Too many app parameters");
  for (const [key, value] of input) {
    if (!key || key.length > 100 || value.length > 1024)
      throw new Error("Invalid app parameter");
    next.append(`app_${key}`, value);
  }
  const encoded = next.toString();
  if (encoded.length > currentSearch.length + 8192)
    throw new Error("App search is too long");
  return encoded ? `?${encoded}` : "";
}
