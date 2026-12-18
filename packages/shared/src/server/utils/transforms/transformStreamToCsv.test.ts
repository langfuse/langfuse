import { Readable } from "stream";
import { describe, expect, it } from "vitest";
import { transformStreamToCsv } from "./transformStreamToCsv";

async function runCsvTransform(
  rows: Record<string, unknown>[],
): Promise<string> {
  const chunks: Buffer[] = [];
  const stream = Readable.from(rows, { objectMode: true }).pipe(
    transformStreamToCsv(),
  );

  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }

  return Buffer.concat(chunks).toString("utf8");
}

describe("transformStreamToCsv", () => {
  it.each([
    ["equals", "=cmd|'/C calc'!A0"],
    ["plus", "+SUM(A1:A2)"],
    ["minus", "-1+1"],
    ["at", "@SUM(1+1)*cmd|'/C calc'!A0"],
    ["leading tab", "\t=1+1"],
    ["leading carriage return", "\r=1+1"],
  ])(
    "neutralizes %s formula prefixes in headers and string cells",
    async (_label, payload) => {
      const csv = await runCsvTransform([
        {
          id: "row-1",
          payload,
          [payload]: "ok",
        },
      ]);

      const [headerLine, rowLine] = csv.trimEnd().split("\n");
      const escapedPayload = payload.replace(/"/g, '""');

      expect(headerLine).toContain(`"'${escapedPayload}"`);
      expect(rowLine).toContain(`"'${escapedPayload}"`);
    },
  );

  it("preserves finite negative numbers and safe strings without prefixing", async () => {
    const csv = await runCsvTransform([
      {
        id: "trace-1",
        latency: -0.25,
        metadata: JSON.stringify({ key: "=not-leading" }),
        notes: 'normal, "quoted" text',
      },
    ]);

    expect(csv).toBe(
      '"id","latency","metadata","notes"\n' +
        '"trace-1","-0.25","{""key"":""=not-leading""}","normal, ""quoted"" text"\n',
    );
  });
});
