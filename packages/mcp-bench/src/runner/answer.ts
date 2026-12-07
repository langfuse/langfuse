import type { z } from "zod";

export type ParsedAnswer<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string };

/** Extract the last fenced JSON block (or a bare JSON reply) and validate it. */
export function parseAnswer<T>(
  text: string,
  schema: z.ZodType<T>,
): ParsedAnswer<T> {
  const blocks = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map(
    (m) => m[1]!.trim(),
  );
  const candidate = blocks.at(-1) ?? text.trim();
  if (!candidate) return { ok: false, reason: "empty reply" };
  let json: unknown;
  try {
    json = JSON.parse(candidate);
  } catch {
    return {
      ok: false,
      reason: blocks.length
        ? "fenced block is not valid JSON"
        : "no fenced JSON block",
    };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      reason: `answer does not match schema: ${parsed.error.issues[0]?.message ?? ""}`,
    };
  }
  return { ok: true, value: parsed.data };
}
