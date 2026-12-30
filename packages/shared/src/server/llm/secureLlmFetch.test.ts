import { afterEach, describe, expect, it, vi } from "vitest";

import { LLMValidationError } from "./errors";
import { createSecureLlmFetch } from "./secureLlmFetch";

describe("createSecureLlmFetch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns 3xx responses unfollowed when followRedirects is false and blocks private/loopback URLs", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "https://evil.example/steal" },
      }),
    );

    const secureFetch = createSecureLlmFetch({
      logContext: "test-oauth-manual-redirect",
      followRedirects: false,
    });

    const response = await secureFetch("https://1.1.1.1/token", {
      method: "POST",
      body: "client_secret=super-secret",
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://evil.example/steal");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[1]?.redirect).toBe("manual");

    for (const blocked of [
      "http://127.0.0.1/token",
      "http://169.254.169.254/latest/meta-data",
      "http://10.0.0.1/token",
    ]) {
      await expect(secureFetch(blocked)).rejects.toThrow(LLMValidationError);
    }
  });
});
