import { TRPCClientError } from "@trpc/client";
import { describe, expect, it } from "vitest";

import {
  formatReactivationError,
  shouldReportReactivationError,
} from "./formatReactivationError";

function makeTrpcError(params: {
  message: string;
  code: string;
  httpStatus: number;
}) {
  return TRPCClientError.from({
    error: {
      code: -32000,
      message: params.message,
      data: {
        code: params.code,
        httpStatus: params.httpStatus,
      },
    },
  });
}

describe("formatReactivationError", () => {
  it("explains missing model configuration on 412 without exposing internal paths", () => {
    const error = makeTrpcError({
      code: "PRECONDITION_FAILED",
      httpStatus: 412,
      message:
        'No valid LLM model found for evaluator "Quality judge". No default model or custom model configured for project proj-123. Configure an LLM connection for this project under Settings → LLM Connections (/project/proj-123/settings/llm-connections) before creating llm_as_judge evaluators.',
    });

    expect(formatReactivationError(error)).toBe(
      "Couldn't reactivate this evaluator because no model is configured. Select a model or set a project default evaluation model, then try again.",
    );
  });

  it("explains missing provider connection on 412", () => {
    const error = makeTrpcError({
      code: "PRECONDITION_FAILED",
      httpStatus: 412,
      message:
        'No valid LLM model found for evaluator "Quality judge". API key for provider "openai" not found in project proj-123. Configure an LLM connection for this project under Settings → LLM Connections (/project/proj-123/settings/llm-connections) before creating llm_as_judge evaluators.',
    });

    expect(formatReactivationError(error)).toBe(
      'Couldn\'t reactivate this evaluator because no LLM connection is configured for "openai". Add the connection in LLM connections settings, then try again.',
    );
  });

  it("explains code evaluator precondition errors plainly", () => {
    const error = makeTrpcError({
      code: "PRECONDITION_FAILED",
      httpStatus: 412,
      message:
        "Only LLM and decision-model evaluators can be reactivated with a model test.",
    });

    expect(formatReactivationError(error)).toBe(
      "Code evaluators can't be reactivated with a model test. Update and save the evaluator instead.",
    );
  });

  it("falls back to plain copy when 412 carries only a raw status title", () => {
    const error = makeTrpcError({
      code: "PRECONDITION_FAILED",
      httpStatus: 412,
      message: "Precondition Failed",
    });

    expect(formatReactivationError(error)).toBe(
      "Couldn't reactivate this evaluator. Check its model and LLM connection configuration, then try again.",
    );
  });

  it("does not expose raw server errors on 500", () => {
    const error = makeTrpcError({
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
      message: "connect ECONNREFUSED 127.0.0.1:5432",
    });

    expect(formatReactivationError(error)).toBe(
      "Couldn't reactivate this evaluator right now. Please try again.",
    );
  });
});

describe("shouldReportReactivationError", () => {
  it("skips Sentry reporting for expected 412 precondition failures and reports unexpected ones", () => {
    expect(
      shouldReportReactivationError(
        makeTrpcError({
          code: "PRECONDITION_FAILED",
          httpStatus: 412,
          message: "No default model or custom model configured",
        }),
      ),
    ).toBe(false);

    expect(
      shouldReportReactivationError(
        makeTrpcError({
          code: "CONFLICT",
          httpStatus: 409,
          message: "Version conflict",
        }),
      ),
    ).toBe(true);

    expect(
      shouldReportReactivationError(
        makeTrpcError({
          code: "INTERNAL_SERVER_ERROR",
          httpStatus: 500,
          message: "Unexpected error",
        }),
      ),
    ).toBe(true);

    expect(shouldReportReactivationError(new Error("network failure"))).toBe(
      true,
    );
  });
});
