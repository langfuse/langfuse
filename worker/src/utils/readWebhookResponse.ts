const MAX_RESPONSE_BYTES = 64 * 1024;

export async function readWebhookResponse(response: Response): Promise<string> {
  if (!response.body) return "";

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let remaining = MAX_RESPONSE_BYTES;
  let body = "";
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read();
      if (done) return body + decoder.decode();
      const chunk = value.subarray(0, remaining);
      body += decoder.decode(chunk, { stream: true });
      remaining -= chunk.byteLength;
    }
    void reader.cancel().catch(() => undefined);
    return body;
  } finally {
    reader.releaseLock();
  }
}
