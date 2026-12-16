import { Readable } from "node:stream";
import type { NextApiRequest } from "next";
import { describe, expect, it } from "vitest";

import { InvalidRequestError, PayloadTooLargeError } from "@langfuse/shared";
import {
  config,
  parseDatasetItemsBody,
} from "@/src/pages/api/public/dataset-items";

function makeStreamRequest(
  payload: string,
  headers: Record<string, string> = {},
): NextApiRequest {
  const stream = Readable.from([Buffer.from(payload, "utf8")]);
  return Object.assign(stream, {
    headers: {
      "content-type": "application/json",
      ...headers,
    },
  }) as unknown as NextApiRequest;
}

describe("POST /api/public/dataset-items body parsing", () => {
  it("disables Next.js default bodyParser", () => {
    expect(config.api.bodyParser).toBe(false);
  });

  it("preserves integers beyond Number.MAX_SAFE_INTEGER as strings", async () => {
    const req = makeStreamRequest(
      JSON.stringify({ datasetName: "orders-set", id: "order-item-1" }).replace(
        "}",
        ',"input":{"order_id":12345678901234567890},"expectedOutput":{"safe":42,"big":-9007199254740993},"metadata":{"seq":9223372036854775807}}',
      ),
    );

    const parsed = await parseDatasetItemsBody(req);

    expect(parsed).toEqual({
      datasetName: "orders-set",
      id: "order-item-1",
      input: { order_id: "12345678901234567890" },
      expectedOutput: { safe: 42, big: "-9007199254740993" },
      metadata: { seq: "9223372036854775807" },
    });
  });

  it("throws InvalidRequestError on malformed JSON", async () => {
    const req = makeStreamRequest('{"datasetName": "orders-set",');

    await expect(parseDatasetItemsBody(req)).rejects.toThrow(
      InvalidRequestError,
    );
  });

  it("throws PayloadTooLargeError when body exceeds 4.5mb", async () => {
    const oversized = `{"datasetName":"d","input":"${"a".repeat(5 * 1024 * 1024)}"}`;
    const req = makeStreamRequest(oversized);

    await expect(parseDatasetItemsBody(req)).rejects.toThrow(
      PayloadTooLargeError,
    );
  });

  it("returns undefined for an empty body", async () => {
    const req = makeStreamRequest("   ");

    await expect(parseDatasetItemsBody(req)).resolves.toBeUndefined();
  });
});
