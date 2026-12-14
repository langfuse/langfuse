import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useNewConversationRequest } from "./useNewConversationRequest";

describe("useNewConversationRequest", () => {
  it("keeps a refused request and clears it once the run has started", async () => {
    const submit = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const onAfterStart = vi.fn();
    const { result } = renderHook(() =>
      useNewConversationRequest({
        entryPoint: "home_composer",
        onBeforeSend: () => true,
        submit,
        onAfterStart,
      }),
    );

    act(() => {
      result.current.setRequest(" Why did latency spike? ");
    });
    await act(() => result.current.send());

    expect(result.current.request).toBe(" Why did latency spike? ");
    expect(onAfterStart).not.toHaveBeenCalled();

    await act(() => result.current.send());

    expect(result.current.request).toBe("");
    expect(onAfterStart).toHaveBeenCalledWith("Why did latency spike?");
  });
});
