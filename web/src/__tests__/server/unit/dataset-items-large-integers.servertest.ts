import { Readable } from "node:stream";
import type { NextApiRequest, NextApiResponse } from "next";
import { describe, expect, it, vi } from "vitest";

import { BaseError, InvalidRequestError } from "@langfuse/shared";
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

  it("throws 413 BaseError, resumes stream, and closes connection when body exceeds 4.5mb", async () => {
    const oversized = `{"datasetName":"d","input":"${"a".repeat(5 * 1024 * 1024)}"}`;
    const req = makeStreamRequest(oversized);
    const resumeSpy = vi.spyOn(req, "resume");
    const setHeader = vi.fn();
    const res = { setHeader } as unknown as NextApiResponse;

    await expect(parseDatasetItemsBody(req, res)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof BaseError &&
        err.httpCode === 413 &&
        err.name === "PayloadTooLargeError" &&
        err.message === "Request body exceeds the 4.5mb limit",
    );
    expect(resumeSpy).toHaveBeenCalled();
    expect(req.isPaused()).toBe(false);
    expect(setHeader).toHaveBeenCalledWith("Connection", "close");
  });

  it("returns undefined for an empty body", async () => {
    const req = makeStreamRequest("   ");

    await expect(parseDatasetItemsBody(req)).resolves.toBeUndefined();
  });
});
