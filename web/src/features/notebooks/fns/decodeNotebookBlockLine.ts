export function decodeNotebookBlockLine(
  line: string,
):
  | { kind: "empty" }
  | { kind: "invalid"; error: unknown }
  | { kind: "decoded"; value: unknown } {
  if (!line.trim()) return { kind: "empty" };
  try {
    return { kind: "decoded", value: JSON.parse(line) };
  } catch (error) {
    return { kind: "invalid", error };
  }
}
