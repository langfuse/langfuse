import { act, renderHook } from "@testing-library/react";
import { TRPCClientError } from "@trpc/client";
import { useForm } from "react-hook-form";
import { describe, expect, it, vi } from "vitest";

import { useFormSubmission } from "./useFormSubmission";

const { showErrorToastMock } = vi.hoisted(() => ({
  showErrorToastMock: vi.fn(),
}));

vi.mock("@/src/features/notifications/showErrorToast", () => ({
  showErrorToast: showErrorToastMock,
}));

describe("useFormSubmission", () => {
  it("keeps a reset made after a successful submit, so later typing does not validate", async () => {
    const { result } = renderHook(() => {
      const form = useForm({ defaultValues: { name: "" } });
      const submission = useFormSubmission(form, {
        area: "projects",
        fallbackError: "Couldn't rename the project. Try again.",
        onSubmit: async () => undefined,
        onAfterSubmitSuccess: () => form.reset(),
      });
      return { submission, isSubmitted: form.formState.isSubmitted };
    });

    await act(() => result.current.submission.handleSubmit());

    expect(result.current.isSubmitted).toBe(false);
    expect(result.current.submission.submitFeedback).toEqual({
      variant: "success",
      text: "Saved",
    });
  });

  it("falls back to an error toast when the form unmounts before the request fails", async () => {
    let rejectSave: (error: unknown) => void = () => undefined;
    const save = new Promise<void>((_resolve, reject) => {
      rejectSave = reject;
    });
    const { result, unmount } = renderHook(() =>
      useFormSubmission(
        useForm({ defaultValues: { name: "Answer quality" } }),
        {
          area: "score-configs",
          fallbackError: "Couldn't create the score config. Try again.",
          onSubmit: () => save,
        },
      ),
    );

    let submitted: Promise<void> = Promise.resolve();
    act(() => {
      submitted = result.current.handleSubmit();
    });
    unmount();
    const message = "A score config with this name already exists";
    rejectSave(
      new TRPCClientError(message, {
        result: {
          error: {
            message,
            code: -32009,
            data: { code: "CONFLICT", httpStatus: 409 },
          },
        },
      }),
    );
    await submitted;

    expect(showErrorToastMock).toHaveBeenCalledWith(
      "Conflict",
      message,
      expect.objectContaining({ trpcCode: "CONFLICT" }),
      "WARNING",
      undefined,
      undefined,
      "trpc",
    );
  });
});
