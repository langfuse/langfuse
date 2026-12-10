import type { z } from "zod";

export type ParsedAnswer<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string };

function tryJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/**
 * Extract the answer: the last fenced block (any info string) that holds
 * valid JSON, or a bare JSON reply. Then validate it against the schema.
 */
export function parseAnswer<T>(
  text: string,
  schema: z.ZodType<T>,
): ParsedAnswer<T> {
  const blocks = [...text.matchAll(/```[^\n`]*\n([\s\S]*?)```/g)].map((m) =>
    m[1]!.trim(),
  );
  if (blocks.length === 0 && !text.trim())
    return { ok: false, reason: "empty reply" };
  const json =
    blocks.length > 0
      ? blocks
          .map(tryJson)
          .reverse()
          .find((r) => r.ok)
      : tryJson(text.trim());
  if (!json?.ok) {
    return {
      ok: false,
      reason:
        blocks.length > 0
          ? "no fenced block is valid JSON"
          : "no fenced JSON block",
    };
  }
  const parsed = schema.safeParse(json.value);
  if (!parsed.success) {
    return {
      ok: false,
      reason: `answer does not match schema: ${parsed.error.issues[0]?.message ?? ""}`,
    };
  }
  return { ok: true, value: parsed.data };
}
