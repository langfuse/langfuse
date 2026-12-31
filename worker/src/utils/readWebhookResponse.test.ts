import { describe, expect, it, vi } from "vitest";
import { readWebhookResponse } from "./readWebhookResponse";

describe("readWebhookResponse", () => {
  it("handles responses without a body", async () => {
    await expect(readWebhookResponse(new Response(null))).resolves.toBe("");
  });

  it("decodes UTF-8 across chunks and releases the reader", async () => {
    const bytes = new TextEncoder().encode("café");
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(0, 4));
          controller.enqueue(bytes.subarray(4));
          controller.close();
        },
      }),
    );

    await expect(readWebhookResponse(response)).resolves.toBe("café");
    expect(response.body?.locked).toBe(false);
  });

  it("cancels at 64 KiB without returning a partial character", async () => {
    const prefix = "a".repeat(64 * 1024 - 1);
    const cancel = vi.fn().mockRejectedValue(new Error("Already closed"));
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(prefix + "€rest"));
        },
        cancel,
      }),
    );

    await expect(readWebhookResponse(response)).resolves.toBe(prefix);
    expect(cancel).toHaveBeenCalledOnce();
    expect(response.body?.locked).toBe(false);
  });

  it("propagates read failures and releases the reader", async () => {
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error("Read failed"));
        },
      }),
    );

    await expect(readWebhookResponse(response)).rejects.toThrow("Read failed");
    expect(response.body?.locked).toBe(false);
  });
});
