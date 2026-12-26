import { Readable } from "stream";
import { describe, expect, it } from "vitest";
import { transformStreamToCsv } from "../../../packages/shared/src/server/utils/transforms/transformStreamToCsv";
import {
  prependUtf8Bom,
  UTF8_BOM,
} from "../../../packages/shared/src/server/utils/transforms/utf8Bom";

const UTF8_BOM_BYTES = Buffer.from([0xef, 0xbb, 0xbf]);

const collect = async (stream: NodeJS.ReadableStream): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks);
};

const runCsv = async (
  rows: Record<string, unknown>[],
  options?: { bom?: boolean },
): Promise<string> => {
  const stream = Readable.from(rows).pipe(transformStreamToCsv(options));
  return (await collect(stream)).toString("utf8");
};

describe("transformStreamToCsv", () => {
  const rows = [
    { id: "trace-1", input: "你好，世界" },
    { id: "trace-2", input: "日本語のテキスト" },
  ];

  it("omits the BOM by default", async () => {
    const csv = await runCsv(rows);

    expect(csv.startsWith(UTF8_BOM)).toBe(false);
    expect(csv.startsWith('"id","input"')).toBe(true);
  });

  it("prepends the BOM once, ahead of the header row, when requested", async () => {
    const csv = await runCsv(rows, { bom: true });

    expect(Buffer.from(csv, "utf8").subarray(0, 3)).toEqual(UTF8_BOM_BYTES);
    expect(csv.split(UTF8_BOM)).toHaveLength(2);
    expect(csv.slice(UTF8_BOM.length).startsWith('"id","input"')).toBe(true);
    expect(csv).toContain('"你好，世界"');
    expect(csv.trimEnd().split("\n")).toHaveLength(rows.length + 1);
  });
});

describe("prependUtf8Bom", () => {
  it("writes the BOM once before the first bytes, even after empty chunks", async () => {
    const source = Readable.from([
      Buffer.alloc(0),
      Buffer.from('"id"\n'),
      Buffer.from('"a"\n'),
    ]);

    const out = await collect(source.pipe(prependUtf8Bom()));

    expect(out.subarray(0, 3)).toEqual(UTF8_BOM_BYTES);
    expect(out.subarray(3).toString("utf8")).toBe('"id"\n"a"\n');
  });

  it("keeps a stream with no bytes empty", async () => {
    const out = await collect(
      Readable.from([Buffer.alloc(0)]).pipe(prependUtf8Bom()),
    );

    expect(out.length).toBe(0);
  });
});
