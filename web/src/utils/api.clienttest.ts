// @vitest-environment node

import {
  InfiniteQueryObserver,
  keepPreviousData,
  QueryObserver,
} from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { vi } from "vitest";
import type { ShowErrorToastOptions } from "@/src/features/notifications/showErrorToast";
import type { AppRouter } from "@/src/server/api/root";
import {
  createAppQueryClient,
  ERROR_DEBOUNCE_MS,
  EXPECTED_TRPC_CONFLICT_PATHS,
  EXPECTED_TRPC_ERROR_CODES,
  buildIdLink,
  captureBuildId,
  fetchWithParseErrorStatus,
  getApproxTrpcGetUrlBytes,
  getTrpcErrorCode,
  getTrpcErrorFingerprint,
  getTrpcErrorPath,
  isExpectedTrpcClientError,
  isNetworkConnectivityError,
  isTrpcResponseParseError,
  MAX_TRPC_GET_URL_BYTES,
  QUERY_ERROR_MERGE_WINDOW_MS,
  QUERY_ERROR_TOAST_ID,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
  shouldRetryQuery,
  shouldRetryResourceQuery,
  shouldSendQueryAsPost,
} from "@/src/utils/api";
import { EXPECTED_TRPC_BAD_REQUEST_PATHS } from "@/src/utils/trpcErrorClassification";
import { isTrpcZodValidationError } from "@/src/utils/trpcValidationError";
import { TrpcNonJsonResponseError } from "@/src/utils/trpcResponseParseError";
import {
  getTrpcToastOperation,
  rememberTrpcToastOperation,
} from "@/src/utils/trpcToastOperation";

const {
  captureExceptionMock,
  addBreadcrumbMock,
  showErrorToastMock,
  showVersionUpdateToastMock,
} = vi.hoisted(() => ({
  captureExceptionMock: vi.fn(),
  addBreadcrumbMock: vi.fn(),
  showErrorToastMock: vi.fn(),
  showVersionUpdateToastMock: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({
  captureException: captureExceptionMock,
  addBreadcrumb: addBreadcrumbMock,
}));

vi.mock("@/src/features/notifications/showErrorToast", () => ({
  showErrorToast: showErrorToastMock,
}));

// Tripwire for the deleted `showVersionUpdateToast` path: 400/404 plus a
// mismatched `x-build-id` must not be remapped to a refresh toast.
vi.mock("@/src/features/notifications/showVersionUpdateToast", () => ({
  showVersionUpdateToast: showVersionUpdateToastMock,
}));

/** A JSON.parse SyntaxError annotated with the HTTP status it was parsed
 * from, as produced by `fetchWithParseErrorStatus`. */
const parseErrorWithStatus = (message: string, status: number) => {
  const cause: SyntaxError & { responseStatus?: number } = new SyntaxError(
    message,
  );
  cause.responseStatus = status;
  return cause;
};

/** Builds a TRPCClientError with the given server error shape (code/path). */
const trpcServerError = (opts: {
  code: string;
  httpStatus: number;
  path?: string;
  message?: string;
  zodError?: unknown;
}) =>
  TRPCClientError.from({
    error: {
      code: -32600,
      message: opts.message ?? opts.code,
      data: {
        code: opts.code,
        httpStatus: opts.httpStatus,
        ...(opts.path !== undefined ? { path: opts.path } : {}),
        ...(opts.zodError !== undefined ? { zodError: opts.zodError } : {}),
      },
    },
  });

/** Zod 4 stringifies input failures as a JSON issue list — the toast users see today. */
const ZOD4_TOO_SMALL_MESSAGE = JSON.stringify([
  {
    origin: "string",
    code: "too_small",
    minimum: 1,
    inclusive: true,
    path: ["name"],
    message: "Too small: expected string to have >=1 characters",
  },
]);

describe("buildIdLink toast operation context", () => {
  it("remembers the procedure path for a non-JSON response error", async () => {
    const cause = new TrpcNonJsonResponseError(504);
    const requestError = TRPCClientError.from(cause);
    const execute = buildIdLink()({} as never);
    const result = execute({
      op: {
        id: 1,
        type: "query",
        path: "prompts.allVersions",
        input: undefined,
        context: {},
        signal: undefined,
      },
      next: () =>
        observable((observer) => {
          observer.error(requestError);
        }),
    });

    await new Promise<void>((resolve, reject) => {
      result.subscribe({
        next: () => reject(new Error("expected request to fail")),
        error: (error) => {
          expect(error).toBe(requestError);
          expect(getTrpcErrorPath(error)).toBe("prompts.allVersions");
          resolve();
        },
        complete: () => reject(new Error("expected request to fail")),
      });
    });
  });

  it("records the typed request path before forwarding a transport error", async () => {
    const requestError = new TypeError("Failed to fetch");
    const execute = buildIdLink()({} as never);
    const result = execute({
      op: {
        id: 1,
        type: "query",
        path: "projects.create",
        input: undefined,
        context: {},
        signal: undefined,
      },
      next: () =>
        observable((observer) => {
          // Exercise the defensive runtime seam even though compliant tRPC
          // links normally wrap transport failures in TRPCClientError.
          observer.error(requestError as unknown as TRPCClientError<AppRouter>);
        }),
    });

    await new Promise<void>((resolve, reject) => {
      result.subscribe({
        next: () => reject(new Error("expected request to fail")),
        error: (error) => {
          expect(error).toBe(requestError);
          expect(getTrpcToastOperation(error)).toBe("projects.create");
          resolve();
        },
        complete: () => reject(new Error("expected request to fail")),
      });
    });
  });
});

describe("isNetworkConnectivityError", () => {
  it("detects the reported failed fetch error without a response", () => {
    const error = TRPCClientError.from(new TypeError("Failed to fetch"));

    expect(isNetworkConnectivityError(error)).toBe(true);
  });

  it("detects the reported failed fetch error with a hostname suffix", () => {
    const error = TRPCClientError.from(
      new TypeError("Failed to fetch (cloud.langfuse.com)"),
    );

    expect(isNetworkConnectivityError(error)).toBe(true);
  });

  it("does not treat other network failures as connectivity errors", () => {
    const error = TRPCClientError.from(new TypeError("Load failed"));

    expect(isNetworkConnectivityError(error)).toBe(false);
  });

  it("does not treat tRPC server errors as connectivity errors", () => {
    const error = TRPCClientError.from({
      error: {
        code: -32603,
        message: "Internal server error",
        data: {
          code: "INTERNAL_SERVER_ERROR",
          httpStatus: 500,
          path: "events.all",
        },
      },
    });

    expect(isNetworkConnectivityError(error)).toBe(false);
  });

  it("does not treat response parsing errors as connectivity errors", () => {
    const error = TRPCClientError.from(new SyntaxError("Unexpected token <"), {
      meta: {
        response: new Response("<html></html>", { status: 502 }),
      },
    });

    expect(isNetworkConnectivityError(error)).toBe(false);
  });

  it("does not treat non-tRPC errors as connectivity errors", () => {
    expect(isNetworkConnectivityError(new TypeError("Failed to fetch"))).toBe(
      false,
    );
  });
});

describe("isTrpcResponseParseError", () => {
  it("detects a JSON.parse failure on the response body (Firefox message)", () => {
    const error = TRPCClientError.from(
      new SyntaxError(
        "JSON.parse: unexpected character at line 1 column 1 of the JSON data",
      ),
      {
        meta: { response: new Response("<html></html>", { status: 200 }) },
      },
    );

    expect(isTrpcResponseParseError(error)).toBe(true);
  });

  it("detects a truncated response body (Chromium message)", () => {
    const error = TRPCClientError.from(
      new SyntaxError("Unexpected end of JSON input"),
    );

    expect(isTrpcResponseParseError(error)).toBe(true);
  });

  // Negative fixtures: real errors MUST still flow to Sentry. If any of these
  // start returning true, the suppression rule has grown a hole that hides a
  // genuine bug.
  it("does not match tRPC server errors (a parsed error envelope)", () => {
    const error = trpcServerError({
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
      path: "events.all",
    });

    expect(isTrpcResponseParseError(error)).toBe(false);
  });

  it("does not match network connectivity failures", () => {
    const error = TRPCClientError.from(new TypeError("Failed to fetch"));

    expect(isTrpcResponseParseError(error)).toBe(false);
  });

  it("does not match a TRPCClientError with a non-SyntaxError cause", () => {
    const error = TRPCClientError.from(new Error("boom"));

    expect(isTrpcResponseParseError(error)).toBe(false);
  });

  it("does not match a raw JSON.parse SyntaxError thrown by app code", () => {
    // Not wrapped by the tRPC client — in handleTrpcError it takes the
    // non-TRPC branch and is captured unchanged.
    expect(
      isTrpcResponseParseError(new SyntaxError("Unexpected end of JSON input")),
    ).toBe(false);
    expect(isTrpcResponseParseError(null)).toBe(false);
    expect(isTrpcResponseParseError(undefined)).toBe(false);
  });

  // Request-too-large (414/431) parse failures are the app-owned
  // oversized-GET-URL bug class (see sendAsPostOption) and MUST keep
  // flowing to Sentry.
  it.each([414, 431])(
    "does not match a parse failure annotated with HTTP %i",
    (status) => {
      const error = TRPCClientError.from(
        parseErrorWithStatus("Unexpected end of JSON input", status),
      );

      expect(isTrpcResponseParseError(error)).toBe(false);
    },
  );

  it("does not match a parse failure whose link meta shows HTTP 431", () => {
    const error = TRPCClientError.from(
      new SyntaxError("Unexpected end of JSON input"),
      { meta: { response: new Response("", { status: 431 }) } },
    );

    expect(isTrpcResponseParseError(error)).toBe(false);
  });

  it("matches a parse failure annotated with a non-request-too-large status", () => {
    const error = TRPCClientError.from(
      parseErrorWithStatus(
        "JSON.parse: unexpected character at line 1 column 1 of the JSON data",
        200,
      ),
    );

    expect(isTrpcResponseParseError(error)).toBe(true);
  });

  // Safari's Response.json() rejects with a DOMException whose name is
  // "SyntaxError" — it is not `instanceof SyntaxError` (LANGFUSE-55X).
  it("matches Safari's Response.json() DOMException", () => {
    const cause = new DOMException(
      "The string did not match the expected pattern.",
      "SyntaxError",
    );
    const error = TRPCClientError.from(cause);

    expect(cause instanceof SyntaxError).toBe(false);
    expect(isTrpcResponseParseError(error)).toBe(true);
  });
});

describe("shouldSendQueryAsPost", () => {
  const queryOp = (
    input: unknown,
    context: Record<string, unknown> = {},
    path = "traces.all",
  ) => ({
    type: "query" as const,
    path,
    input,
    context,
  });

  it("keeps small queries on GET", () => {
    expect(
      shouldSendQueryAsPost(
        queryOp({ projectId: "proj_1", filter: [], page: 0, limit: 50 }),
      ),
    ).toBe(false);
  });

  it("honors the explicit sendAsPost context flag", () => {
    expect(
      shouldSendQueryAsPost(
        queryOp({ projectId: "proj_1" }, { sendAsPost: true }),
      ),
    ).toBe(true);
  });

  it("routes a traces.all query whose filter would blow the GET URL as POST", () => {
    // Session-storage-only filter states can exceed the page-URL budget
    // (MAX_URL_FILTER_QUERY_LENGTH) and still be sent as tRPC input. ~200
    // user IDs is the shape that 431s the GET request line.
    const input = {
      projectId: "proj_1",
      filter: [
        {
          column: "userId",
          type: "stringOptions",
          operator: "none of",
          value: Array.from(
            { length: 200 },
            (_, i) => `user-${i}-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`,
          ),
        },
      ],
      page: 0,
      limit: 50,
    };

    expect(getApproxTrpcGetUrlBytes("traces.all", input)).toBeGreaterThan(
      MAX_TRPC_GET_URL_BYTES,
    );
    // Auto-routing does not set `sendAsPost` on the op; the 414/431 diagnostic
    // must use `shouldSendQueryAsPost`, not the explicit flag alone.
    const op = queryOp(input);
    expect(op.context.sendAsPost).not.toBe(true);
    expect(shouldSendQueryAsPost(op)).toBe(true);
  });

  it("routes a traces.metrics query whose id list would blow the GET URL as POST", () => {
    const input = {
      projectId: "proj_1",
      filter: [],
      traceIds: Array.from(
        { length: 100 },
        (_, i) => `trace-${i.toString().padStart(3, "0")}-${"x".repeat(36)}`,
      ),
    };

    expect(getApproxTrpcGetUrlBytes("traces.metrics", input)).toBeGreaterThan(
      MAX_TRPC_GET_URL_BYTES,
    );
    expect(shouldSendQueryAsPost(queryOp(input, {}, "traces.metrics"))).toBe(
      true,
    );
  });

  it("does not force mutations onto the methodOverride POST link", () => {
    expect(
      shouldSendQueryAsPost({
        type: "mutation",
        path: "traces.deleteMany",
        input: {
          projectId: "proj_1",
          traceIds: Array.from({ length: 200 }, (_, i) => `t-${i}`),
        },
        context: {},
      }),
    ).toBe(false);
  });
});

const responseWithJson = (
  body: BodyInit | null,
  status: number,
  contentType: string,
  json?: () => Promise<unknown>,
) => {
  const response = new Response(body, {
    status,
    headers: { "content-type": contentType },
  });
  if (json) response.json = json;
  return response;
};

describe("fetchWithParseErrorStatus", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("wraps an empty non-JSON body with the response HTTP status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 431 })),
    );

    const response = await fetchWithParseErrorStatus("http://localhost/x");
    await expect(response.json()).rejects.toMatchObject({
      name: "TrpcNonJsonResponseError",
      responseStatus: 431,
    });
  });

  it("returns parsed JSON unchanged when the body is valid JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response('{"ok":true}', {
            status: 200,
            headers: { "content-type": "application/json; charset=utf-8" },
          }),
      ),
    );

    const response = await fetchWithParseErrorStatus("http://localhost/x");
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it.each([
    [502, "text/html"],
    [504, "text/html; charset=utf-8"],
  ] as const)(
    "does not parse a %i %s gateway body",
    async (status, contentType) => {
      const response = new Response("<html><title>gateway</title></html>", {
        status,
        headers: { "content-type": contentType },
      });
      const json = vi.fn(response.json.bind(response));
      response.json = json;
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => response),
      );

      const wrapped = await fetchWithParseErrorStatus(
        "http://localhost/api/trpc/prompts.allVersions",
      );
      await expect(wrapped.json()).rejects.toMatchObject({
        name: "TrpcNonJsonResponseError",
        responseStatus: status,
      });
      expect(json).not.toHaveBeenCalled();
    },
  );

  it("wraps Chrome's Response.json() SyntaxError with the HTTP status", async () => {
    const chrome = new SyntaxError(
      "Failed to execute 'json' on 'Response': Unexpected token '<', \"<html>\" is not valid JSON",
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        responseWithJson("<html>", 502, "application/json", async () => {
          throw chrome;
        }),
      ),
    );

    const response = await fetchWithParseErrorStatus("http://localhost/x");
    const thrown = await response.json().then(
      () => {
        throw new Error("expected json() to reject");
      },
      (error: unknown) => error,
    );

    expect(thrown).toBeInstanceOf(TrpcNonJsonResponseError);
    expect(thrown).toMatchObject({ responseStatus: 502, cause: chrome });
  });

  it("wraps Safari's Response.json() DOMException with the HTTP status", async () => {
    const safari = new DOMException(
      "The string did not match the expected pattern.",
      "SyntaxError",
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        responseWithJson("<html>", 504, "application/json", async () => {
          throw safari;
        }),
      ),
    );

    const response = await fetchWithParseErrorStatus("http://localhost/x");
    const thrown = await response.json().then(
      () => {
        throw new Error("expected json() to reject");
      },
      (error: unknown) => error,
    );

    expect(safari instanceof SyntaxError).toBe(false);
    expect(thrown).toBeInstanceOf(TrpcNonJsonResponseError);
    expect(thrown).toMatchObject({ responseStatus: 504, cause: safari });
  });

  it("wraps Firefox truncated-body TypeError with the HTTP status", async () => {
    const firefox = new TypeError(
      "Content-Length header of network response exceeds response Body.",
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        responseWithJson("", 200, "application/json", async () => {
          throw firefox;
        }),
      ),
    );

    const response = await fetchWithParseErrorStatus("http://localhost/x");
    const thrown = await response.json().then(
      () => {
        throw new Error("expected json() to reject");
      },
      (error: unknown) => error,
    );

    expect(thrown).toBeInstanceOf(TrpcNonJsonResponseError);
    expect(thrown).toMatchObject({ responseStatus: 200, cause: firefox });
  });
});

describe("getTrpcErrorCode / getTrpcErrorPath", () => {
  it("extracts the code and path from a tRPC server error", () => {
    const error = trpcServerError({
      code: "NOT_FOUND",
      httpStatus: 404,
      path: "traces.byId",
    });

    expect(getTrpcErrorCode(error)).toBe("NOT_FOUND");
    expect(getTrpcErrorPath(error)).toBe("traces.byId");
  });

  it("returns undefined for non-tRPC errors", () => {
    expect(getTrpcErrorCode(new Error("boom"))).toBeUndefined();
    expect(getTrpcErrorPath(new Error("boom"))).toBeUndefined();
    expect(getTrpcErrorCode("nope")).toBeUndefined();
    expect(getTrpcErrorPath(null)).toBeUndefined();
  });

  it("returns undefined path when the server shape omits it", () => {
    const error = trpcServerError({ code: "FORBIDDEN", httpStatus: 403 });

    expect(getTrpcErrorCode(error)).toBe("FORBIDDEN");
    expect(getTrpcErrorPath(error)).toBeUndefined();
  });
});

describe("isExpectedTrpcClientError", () => {
  const httpStatusByCode: Record<string, number> = {
    NOT_FOUND: 404,
    FORBIDDEN: 403,
    UNAUTHORIZED: 401,
    UNPROCESSABLE_CONTENT: 422,
  };

  // Expected, user-facing states — must be suppressed (not captured to Sentry).
  it.each(EXPECTED_TRPC_ERROR_CODES)(
    "treats %s as an expected client error",
    (code) => {
      const error = trpcServerError({
        code,
        httpStatus: httpStatusByCode[code],
        path: "traces.byId",
      });

      expect(isExpectedTrpcClientError(error)).toBe(true);
    },
  );

  it("treats the ClickHouse query-guardrail advice as expected", () => {
    // Mirrors the production shape: `withErrorHandling` (web/src/server/api/
    // trpc.ts) maps ClickHouseResourceError to UNPROCESSABLE_CONTENT with the
    // RESOURCE_LIMIT_ERROR_MESSAGE advice; the UI renders it as toast/inline.
    const error = TRPCClientError.from({
      error: {
        code: -32600,
        message:
          "Your query could not be completed. Please narrow your request by adding more specific filters (e.g., a shorter date range).",
        data: {
          code: "UNPROCESSABLE_CONTENT",
          httpStatus: 422,
          path: "traces.metrics",
          errorName: "ClickHouseResourceError",
        },
      },
    });

    expect(isExpectedTrpcClientError(error)).toBe(true);
  });

  // Negative fixtures: real errors MUST still flow to Sentry. If any of these
  // start returning true, the suppression rule has grown a hole that hides a
  // genuine bug.
  it("does not suppress server (5xx) errors", () => {
    const error = trpcServerError({
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
      path: "events.all",
    });

    expect(isExpectedTrpcClientError(error)).toBe(false);
  });

  it("does not suppress client validation errors (BAD_REQUEST / CONFLICT)", () => {
    expect(
      isExpectedTrpcClientError(
        trpcServerError({ code: "BAD_REQUEST", httpStatus: 400 }),
      ),
    ).toBe(false);
    expect(
      isExpectedTrpcClientError(
        trpcServerError({ code: "CONFLICT", httpStatus: 409 }),
      ),
    ).toBe(false);
  });

  it("treats a stale in-app-agent tool approval as expected", () => {
    // decideToolApproval throws CONFLICT only when the parent run is no
    // longer AWAITING_APPROVAL (already decided, expired, or cancelled).
    // The UI toasts "Reload the conversation." — product working as designed.
    const error = trpcServerError({
      code: "CONFLICT",
      httpStatus: 409,
      path: "inAppAgent.decideToolApproval",
      message: "This approval is no longer pending. Reload the conversation.",
    });

    expect(isExpectedTrpcClientError(error)).toBe(true);
  });

  it("does not treat CONFLICT on other procedures as expected", () => {
    // Negative fixture: duplicate-name / unique-constraint CONFLICTs must
    // still reach Sentry. Widening the allowlist would hide those.
    expect(
      isExpectedTrpcClientError(
        trpcServerError({
          code: "CONFLICT",
          httpStatus: 409,
          path: "prompts.create",
        }),
      ),
    ).toBe(false);
    expect(
      isExpectedTrpcClientError(
        trpcServerError({
          code: "CONFLICT",
          httpStatus: 409,
          path: "inAppAgent.startRun",
        }),
      ),
    ).toBe(false);
  });

  it("treats BAD_REQUEST on an allowlisted procedure as expected", () => {
    // Each path throws BAD_REQUEST for rejected user input the UI already
    // explains: a remote-experiment URL, a model or gateway connection, an
    // invite for someone who is already a member or already invited, or a
    // prompt export over the version limit.
    for (const path of EXPECTED_TRPC_BAD_REQUEST_PATHS) {
      expect(
        isExpectedTrpcClientError(
          trpcServerError({
            code: "BAD_REQUEST",
            httpStatus: 400,
            path,
            message:
              "Invalid remote run URL: DNS lookup failed for example.invalid",
          }),
        ),
      ).toBe(true);
    }
  });

  it("does not treat BAD_REQUEST on other procedures as expected", () => {
    // Negative fixture: a missing-projectId / invariant BAD_REQUEST is a
    // client bug and must still reach Sentry. Widening the allowlist
    // would hide those.
    expect(
      isExpectedTrpcClientError(
        trpcServerError({
          code: "BAD_REQUEST",
          httpStatus: 400,
          path: "traces.byId",
          message: "Invalid input, projectId is required",
        }),
      ),
    ).toBe(false);
    expect(
      isExpectedTrpcClientError(
        trpcServerError({
          code: "INTERNAL_SERVER_ERROR",
          httpStatus: 500,
          path: EXPECTED_TRPC_BAD_REQUEST_PATHS[0],
        }),
      ),
    ).toBe(false);
  });

  it("suppresses Zod input validation (empty/too-short fields) as expected user input", () => {
    expect(
      isExpectedTrpcClientError(
        trpcServerError({
          code: "BAD_REQUEST",
          httpStatus: 400,
          path: "prompts.create",
          message: ZOD4_TOO_SMALL_MESSAGE,
        }),
      ),
    ).toBe(true);
    expect(
      isExpectedTrpcClientError(
        trpcServerError({
          code: "BAD_REQUEST",
          httpStatus: 400,
          path: "traces.byId",
          message: `Invalid input, ${ZOD4_TOO_SMALL_MESSAGE}`,
        }),
      ),
    ).toBe(true);
    expect(
      isExpectedTrpcClientError(
        trpcServerError({
          code: "BAD_REQUEST",
          httpStatus: 400,
          path: "prompts.create",
          message: "Invalid input",
          zodError: {
            formErrors: [],
            fieldErrors: {
              name: ["Too small: expected string to have >=1 characters"],
            },
          },
        }),
      ),
    ).toBe(true);
  });

  it("does not treat a non-Zod BAD_REQUEST as validation", () => {
    // Protected-project middleware throws this when `projectId` is missing.
    // That is a client call-site bug (queries firing before pages-router
    // params hydrate), not expected user input — keep capturing until the
    // remaining unguarded pages gate on useReadyRouteParams.
    const error = trpcServerError({
      code: "BAD_REQUEST",
      httpStatus: 400,
      path: "datasets.runsByDatasetId",
      message: "Invalid input, projectId is required",
    });

    expect(isTrpcZodValidationError(error)).toBe(false);
    expect(isExpectedTrpcClientError(error)).toBe(false);
  });

  it("does not suppress an unrecognized tRPC code", () => {
    const error = trpcServerError({
      code: "TEAPOT",
      httpStatus: 418,
    });

    expect(isExpectedTrpcClientError(error)).toBe(false);
  });

  it("does not suppress non-tRPC errors or non-errors", () => {
    expect(isExpectedTrpcClientError(new Error("boom"))).toBe(false);
    expect(isExpectedTrpcClientError(new TypeError("Failed to fetch"))).toBe(
      false,
    );
    expect(isExpectedTrpcClientError({ data: { code: "NOT_FOUND" } })).toBe(
      false,
    );
    expect(isExpectedTrpcClientError(null)).toBe(false);
    expect(isExpectedTrpcClientError(undefined)).toBe(false);
  });
});

describe("shouldRetryQuery", () => {
  it("does not retry a query rejected by the ClickHouse resource guardrail", () => {
    // Production shape minted by `withErrorHandling` (web/src/server/api/
    // trpc.ts) when a query times out or exceeds ClickHouse memory. A retry
    // re-runs the same over-budget query while ClickHouse is still busy with
    // the abandoned attempt.
    const error = TRPCClientError.from({
      error: {
        code: -32600,
        message:
          "Your query could not be completed. Please narrow your request by adding more specific filters (e.g., a shorter date range).",
        data: {
          code: "UNPROCESSABLE_CONTENT",
          httpStatus: 422,
          path: "sessions.allFromEvents",
          errorName: "ClickHouseResourceError",
        },
      },
    });

    expect(shouldRetryQuery(0, error)).toBe(false);
  });

  it("does not retry a missing resource (404)", () => {
    const error = trpcServerError({
      code: "NOT_FOUND",
      httpStatus: 404,
      path: "traces.byId",
    });

    expect(shouldRetryQuery(0, error)).toBe(false);
  });

  it.each([
    [
      "a server error",
      trpcServerError({
        code: "INTERNAL_SERVER_ERROR",
        httpStatus: 500,
        path: "sessions.allFromEvents",
      }),
    ],
    [
      "a network connectivity failure",
      TRPCClientError.from(new TypeError("Failed to fetch")),
    ],
  ])("retries %s up to three times", (_label, error) => {
    expect(shouldRetryQuery(0, error)).toBe(true);
    expect(shouldRetryQuery(2, error)).toBe(true);
    expect(shouldRetryQuery(3, error)).toBe(false);
  });
});

describe("shouldRetryResourceQuery", () => {
  it.each([
    ["UNAUTHORIZED", 401],
    ["UNPROCESSABLE_CONTENT", 422],
  ])("does not retry %s", (code, httpStatus) => {
    const error = trpcServerError({ code, httpStatus, path: "traces.byId" });

    expect(shouldRetryResourceQuery(0, error)).toBe(false);
  });

  it("retries a server error up to three times", () => {
    const error = trpcServerError({
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
      path: "traces.byId",
    });

    expect(shouldRetryResourceQuery(2, error)).toBe(true);
    expect(shouldRetryResourceQuery(3, error)).toBe(false);
  });
});

describe("getTrpcErrorFingerprint", () => {
  // The whole point of the fingerprint: unrelated tRPC failures must STOP
  // grouping into one issue, while retries of the same failure class must
  // keep grouping together.
  it("groups the same code + path together even when messages differ", () => {
    const first = trpcServerError({
      code: "FORBIDDEN",
      httpStatus: 403,
      path: "organizations.delete",
      message: "Deletion of your projects is still being processed",
    });
    const second = trpcServerError({
      code: "FORBIDDEN",
      httpStatus: 403,
      path: "organizations.delete",
      message: "some other server-minted advice",
    });

    expect(getTrpcErrorFingerprint(first)).toEqual(
      getTrpcErrorFingerprint(second),
    );
  });

  it("splits different codes on the same path", () => {
    const forbidden = trpcServerError({
      code: "FORBIDDEN",
      httpStatus: 403,
      path: "traces.deleteMany",
    });
    const internal = trpcServerError({
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
      path: "traces.deleteMany",
    });

    expect(getTrpcErrorFingerprint(forbidden)).not.toEqual(
      getTrpcErrorFingerprint(internal),
    );
  });

  it("splits the same code on different paths", () => {
    const evals = trpcServerError({
      code: "BAD_REQUEST",
      httpStatus: 400,
      path: "evals.createJob",
    });
    const traces = trpcServerError({
      code: "BAD_REQUEST",
      httpStatus: 400,
      path: "traces.deleteMany",
    });

    expect(getTrpcErrorFingerprint(evals)).not.toEqual(
      getTrpcErrorFingerprint(traces),
    );
  });

  it("uses a stable placeholder when the server shape omits the path", () => {
    const error = trpcServerError({ code: "FORBIDDEN", httpStatus: 403 });

    expect(getTrpcErrorFingerprint(error)).toEqual([
      "trpc-client-error",
      "FORBIDDEN",
      "unknown",
    ]);
  });

  it("fingerprints a gateway non-JSON response apart from an app tRPC error", () => {
    const gateway = TRPCClientError.from(new TrpcNonJsonResponseError(504));
    rememberTrpcToastOperation(gateway, "prompts.allVersions");
    const app = trpcServerError({
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
      path: "prompts.allVersions",
    });

    expect(getTrpcErrorFingerprint(gateway)).toEqual([
      "trpc-gateway-response",
      "504",
    ]);
    expect(getTrpcErrorPath(gateway)).toBe("prompts.allVersions");
    expect(getTrpcErrorFingerprint(app)).toEqual([
      "trpc-client-error",
      "INTERNAL_SERVER_ERROR",
      "prompts.allVersions",
    ]);
    expect(getTrpcErrorFingerprint(gateway)).not.toEqual(
      getTrpcErrorFingerprint(app),
    );
  });

  it("never leaks the error message into the fingerprint (bounded cardinality)", () => {
    const message = "user-specific advice with dynamic content 12345";
    const error = trpcServerError({
      code: "UNPROCESSABLE_CONTENT",
      httpStatus: 422,
      path: "traces.metrics",
      message,
    });

    const fingerprint = getTrpcErrorFingerprint(error);
    expect(fingerprint).toEqual([
      "trpc-client-error",
      "UNPROCESSABLE_CONTENT",
      "traces.metrics",
    ]);
    expect(fingerprint.join()).not.toContain("12345");
  });
});

describe("reportTrpcErrorWithoutToast", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    captureExceptionMock.mockClear();
    addBreadcrumbMock.mockClear();
    showErrorToastMock.mockClear();
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it("suppresses a rejected remote-experiment URL (breadcrumb, no capture)", () => {
    reportTrpcErrorWithoutToast(
      trpcServerError({
        code: "BAD_REQUEST",
        httpStatus: 400,
        path: EXPECTED_TRPC_BAD_REQUEST_PATHS[0],
        message:
          "Invalid remote run URL: DNS lookup failed for example.invalid",
      }),
      "experiments",
    );

    expect(captureExceptionMock).not.toHaveBeenCalled();
    expect(addBreadcrumbMock).toHaveBeenCalledTimes(1);
    expect(addBreadcrumbMock.mock.calls[0]![0].data).toMatchObject({
      code: "BAD_REQUEST",
      path: "datasets.triggerRemoteExperiment",
    });
  });

  it("suppresses a stale in-app-agent tool approval (breadcrumb, no capture)", () => {
    reportTrpcErrorWithoutToast(
      trpcServerError({
        code: "CONFLICT",
        httpStatus: 409,
        path: EXPECTED_TRPC_CONFLICT_PATHS[0],
        message: "This approval is no longer pending. Reload the conversation.",
      }),
      "in-app-agent",
    );

    expect(captureExceptionMock).not.toHaveBeenCalled();
    expect(addBreadcrumbMock).toHaveBeenCalledTimes(1);
    expect(addBreadcrumbMock.mock.calls[0]![0].data).toMatchObject({
      code: "CONFLICT",
      path: "inAppAgent.decideToolApproval",
    });
  });

  it("suppresses organization deletion while projects are still purging", () => {
    const error = trpcServerError({
      code: "PRECONDITION_FAILED",
      httpStatus: 412,
      path: "organizations.delete",
      message:
        "Deletion of your projects is still being processed, please try deleting the organization later",
    });

    reportTrpcErrorWithoutToast(error, "organizations");

    expect(captureExceptionMock).not.toHaveBeenCalled();
    expect(addBreadcrumbMock).toHaveBeenCalledTimes(1);
    expect(addBreadcrumbMock.mock.calls[0]![0].data).toMatchObject({
      code: "PRECONDITION_FAILED",
      path: "organizations.delete",
    });
  });

  it("does not capture Zod input validation (empty/too-short fields)", () => {
    reportTrpcErrorWithoutToast(
      trpcServerError({
        code: "BAD_REQUEST",
        httpStatus: 400,
        path: "prompts.create",
        message: ZOD4_TOO_SMALL_MESSAGE,
      }),
      "prompts",
    );

    expect(captureExceptionMock).not.toHaveBeenCalled();
    expect(addBreadcrumbMock).toHaveBeenCalledTimes(1);
  });

  // Negative fixture: real errors MUST still be captured, with the
  // procedure/code fingerprint and tags.
  it("captures CONFLICT on procedures outside the allowlist", () => {
    reportTrpcErrorWithoutToast(
      trpcServerError({
        code: "CONFLICT",
        httpStatus: 409,
        path: "prompts.create",
      }),
      "prompts",
    );

    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    const [, options] = captureExceptionMock.mock.calls[0]!;
    expect(options.tags).toMatchObject({
      area: "trpc",
      "trpc.code": "CONFLICT",
      "trpc.path": "prompts.create",
    });
  });

  it("captures a real (5xx) tRPC error with fingerprint and tags", () => {
    const error = trpcServerError({
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
      path: "projects.create",
    });

    reportTrpcErrorWithoutToast(error, "projects");

    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    const [, options] = captureExceptionMock.mock.calls[0]!;
    expect(options.fingerprint).toEqual([
      "trpc-client-error",
      "INTERNAL_SERVER_ERROR",
      "projects.create",
    ]);
    // tRPC failures keep the seam's own area regardless of the caller's.
    expect(options.tags).toMatchObject({
      area: "trpc",
      "trpc.code": "INTERNAL_SERVER_ERROR",
      "trpc.path": "projects.create",
    });
    expect(options.tags["http.status"]).toBeUndefined();
    expect(options.fingerprint[0]).toBe("trpc-client-error");
  });

  it("does not capture Safari, Chrome, HTML gateway, or Firefox truncated-body parse failures", async () => {
    const safari = TRPCClientError.from(
      new DOMException(
        "The string did not match the expected pattern.",
        "SyntaxError",
      ),
    );
    const chromeCause = new TrpcNonJsonResponseError(
      502,
      new SyntaxError(
        "Failed to execute 'json' on 'Response': Unexpected token '<'",
      ),
    );
    const chrome = TRPCClientError.from(chromeCause);
    rememberTrpcToastOperation(chrome, "prompts.allVersions");
    const html = TRPCClientError.from(new TrpcNonJsonResponseError(504));
    rememberTrpcToastOperation(html, "prompts.allVersions");
    const firefox = TRPCClientError.from(
      new TrpcNonJsonResponseError(
        200,
        new TypeError(
          "Content-Length header of network response exceeds response Body.",
        ),
      ),
    );
    rememberTrpcToastOperation(firefox, "events.all");

    reportTrpcErrorWithoutToast(safari, "prompts");
    reportTrpcErrorWithoutToast(chrome, "prompts");
    reportTrpcErrorWithoutToast(html, "prompts");
    reportTrpcErrorWithoutToast(firefox, "traces");

    expect(captureExceptionMock).not.toHaveBeenCalled();
    expect(addBreadcrumbMock).toHaveBeenCalledTimes(4);
    expect(addBreadcrumbMock.mock.calls[1]![0].data).toMatchObject({
      status: 502,
      path: "prompts.allVersions",
    });
    expect(addBreadcrumbMock.mock.calls[2]![0].data).toMatchObject({
      status: 504,
      path: "prompts.allVersions",
    });
    expect(addBreadcrumbMock.mock.calls[3]![0].data).toMatchObject({
      status: 200,
      path: "events.all",
    });
  });

  it("reports an oversized non-JSON response with http status and procedure path", () => {
    const oversized = TRPCClientError.from(new TrpcNonJsonResponseError(431));
    rememberTrpcToastOperation(oversized, "traces.all");

    reportTrpcErrorWithoutToast(oversized, "traces");

    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    const [, options] = captureExceptionMock.mock.calls[0]!;
    expect(options.tags).toMatchObject({
      area: "trpc",
      "http.status": "431",
      "trpc.path": "traces.all",
    });
    expect(options.fingerprint).toEqual([
      "trpc-client-error",
      "unknown",
      "traces.all",
    ]);
  });

  it("still captures a 5xx on an allowlisted remote-experiment path", () => {
    // Negative fixture: the BAD_REQUEST allowlist must not swallow a real
    // server failure on the same procedure.
    reportTrpcErrorWithoutToast(
      trpcServerError({
        code: "INTERNAL_SERVER_ERROR",
        httpStatus: 500,
        path: EXPECTED_TRPC_BAD_REQUEST_PATHS[0],
      }),
      "experiments",
    );

    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    const [, options] = captureExceptionMock.mock.calls[0]!;
    expect(options.tags).toMatchObject({
      area: "trpc",
      "trpc.code": "INTERNAL_SERVER_ERROR",
      "trpc.path": "datasets.triggerRemoteExperiment",
    });
  });

  it("captures non-tRPC errors with the caller's area (not the seam's `trpc`)", () => {
    reportTrpcErrorWithoutToast(new Error("post-success work failed"), "evals");

    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    const [, options] = captureExceptionMock.mock.calls[0]!;
    expect(options.tags.area).toBe("evals");
  });

  it("never shows the standard error toast (the local onError owns the UX)", () => {
    reportTrpcErrorWithoutToast(
      trpcServerError({
        code: "INTERNAL_SERVER_ERROR",
        httpStatus: 500,
        path: "projects.create",
      }),
      "projects",
    );
    reportTrpcErrorWithoutToast(new Error("boom"), "projects");

    expect(showErrorToastMock).not.toHaveBeenCalled();
  });
});

describe("reportNonTrpcError", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    captureExceptionMock.mockClear();
    addBreadcrumbMock.mockClear();
    showErrorToastMock.mockClear();
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it("swallows TRPCClientErrors (already classified by the react-query default onError)", () => {
    reportNonTrpcError(
      trpcServerError({
        code: "INTERNAL_SERVER_ERROR",
        httpStatus: 500,
        path: "projects.create",
      }),
      "projects",
    );

    expect(captureExceptionMock).not.toHaveBeenCalled();
    expect(showErrorToastMock).not.toHaveBeenCalled();
  });

  // Negative fixture: a genuine non-tRPC failure (post-success callback,
  // router.push, ...) MUST still be captured.
  it("reports non-tRPC errors with the caller's area", () => {
    reportNonTrpcError(new Error("router.push failed"), "organizations", {
      context: "delete-organization",
    });

    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    const [, options] = captureExceptionMock.mock.calls[0]!;
    expect(options.tags.area).toBe("organizations");
    expect(options.extra).toEqual({ context: "delete-organization" });
  });
});

describe("400/404 tRPC errors must not be remapped to a version-update toast", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    captureExceptionMock.mockClear();
    addBreadcrumbMock.mockClear();
    showErrorToastMock.mockClear();
    showVersionUpdateToastMock.mockClear();
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("NEXT_PUBLIC_BUILD_ID", "running-build");
  });

  afterEach(() => {
    warnSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("classifies a 400 even when x-build-id differs from the running build", () => {
    // Evaluators (and any other page) can legitimately 400 while HTML and API
    // are served by different builds. The version-update banner is the only
    // mismatch UX; this seam must still classify the error.
    captureBuildId(
      new Response("", { headers: { "x-build-id": "other-build" } }),
    );

    reportTrpcErrorWithoutToast(
      trpcServerError({
        code: "BAD_REQUEST",
        httpStatus: 400,
        path: "evals.allConfigs",
      }),
      "evals",
    );

    expect(showVersionUpdateToastMock).not.toHaveBeenCalled();
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });

  it("classifies a 404 NOT_FOUND as expected even when build ids differ", () => {
    captureBuildId(
      new Response("", { headers: { "x-build-id": "other-build" } }),
    );

    reportTrpcErrorWithoutToast(
      trpcServerError({
        code: "NOT_FOUND",
        httpStatus: 404,
        path: "evals.byId",
      }),
      "evals",
    );

    expect(showVersionUpdateToastMock).not.toHaveBeenCalled();
    expect(captureExceptionMock).not.toHaveBeenCalled();
    expect(addBreadcrumbMock).toHaveBeenCalledTimes(1);
  });
});

describe("QueryCache error handling (quiet refetches & pile-up guard)", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    captureExceptionMock.mockClear();
    addBreadcrumbMock.mockClear();
    showErrorToastMock.mockClear();
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    warnSpy.mockRestore();
  });

  const lastToastCall = () => {
    const call = showErrorToastMock.mock.calls.at(-1);
    expect(call).toBeDefined();
    return {
      title: call![0] as string,
      description: call![1] as string,
      type: call![3] as "WARNING" | "ERROR",
      path: call![4] as string | undefined,
      options: call![7] as ShowErrorToastOptions | undefined,
    };
  };

  it("toasts once on a first-load query error and captures to Sentry", async () => {
    const queryClient = createAppQueryClient();
    const error = trpcServerError({
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
      path: "traces.all",
      message: "Database unavailable",
    });

    await expect(
      queryClient.fetchQuery({
        queryKey: ["traces.all", { page: 0 }],
        queryFn: async () => {
          throw error;
        },
        retry: false,
      }),
    ).rejects.toBe(error);

    expect(showErrorToastMock).toHaveBeenCalledTimes(1);
    const toast = lastToastCall();
    expect(toast.title).toBe("Internal Server Error");
    expect(toast.path).toBe("traces.all");
    expect(toast.options?.id).toBe(`${QUERY_ERROR_TOAST_ID}-1`);
    expect(toast.options?.action).toBeUndefined();
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });

  it("silences refetch errors when cached data is already on screen while still capturing to Sentry", async () => {
    const queryClient = createAppQueryClient();
    const queryKey = ["scores.getScoreColumns", { projectId: "proj_1" }];
    let shouldFail = false;

    const queryFn = vi.fn(async () => {
      if (shouldFail) {
        throw trpcServerError({
          code: "INTERNAL_SERVER_ERROR",
          httpStatus: 500,
          path: "scores.getScoreColumns",
          message: "Temporary error",
        });
      }
      return { columns: ["accuracy"] };
    });

    await expect(
      queryClient.fetchQuery({ queryKey, queryFn, retry: false }),
    ).resolves.toEqual({ columns: ["accuracy"] });

    shouldFail = true;
    await queryClient.refetchQueries({ queryKey, exact: true });

    expect(showErrorToastMock).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(queryKey)).toEqual({
      columns: ["accuracy"],
    });
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);

    // Non-tRPC refetch error over stale data must also still capture to Sentry
    // (not be treated like `meta.silentAllErrors`).
    const nonTrpcKey = ["custom.widget"];
    let failNonTrpc = false;
    await queryClient.fetchQuery({
      queryKey: nonTrpcKey,
      queryFn: async () => {
        if (failNonTrpc) throw new Error("unexpected parse failure");
        return { rows: [1, 2, 3] };
      },
      retry: false,
    });

    failNonTrpc = true;
    await queryClient.refetchQueries({ queryKey: nonTrpcKey, exact: true });

    expect(showErrorToastMock).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(nonTrpcKey)).toEqual({ rows: [1, 2, 3] });
    expect(captureExceptionMock).toHaveBeenCalledTimes(2);
  });

  it("silences background refetches on loaded infinite queries, but still toasts user-initiated fetchNextPage failures", async () => {
    const queryClient = createAppQueryClient();
    const queryKey = ["events.listCursor", { projectId: "proj_1" }];
    let attempt = 0;

    const infiniteOptions = {
      queryKey,
      initialPageParam: 0,
      getNextPageParam: () => 1,
      retry: false,
      queryFn: async ({ pageParam }: { pageParam: number }) => {
        attempt += 1;
        if (attempt > 1) {
          throw trpcServerError({
            code: "INTERNAL_SERVER_ERROR",
            httpStatus: 500,
            path: "events.listCursor",
          });
        }
        return { items: [`page-${pageParam}`] };
      },
    };

    const observer = new InfiniteQueryObserver(queryClient, infiniteOptions);
    const unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() => {
      expect(observer.getCurrentResult().isSuccess).toBe(true);
    });

    // Background refetch over loaded first page stays silent.
    await queryClient.refetchQueries({ queryKey, exact: true });
    expect(showErrorToastMock).not.toHaveBeenCalled();
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);

    // Explicit user-initiated "Load more" (`fetchNextPage`) still toasts.
    await observer.fetchNextPage();
    unsubscribe();

    expect(showErrorToastMock).toHaveBeenCalledTimes(1);
    expect(lastToastCall().path).toBe("events.listCursor");
    expect(queryClient.getQueryData(queryKey)).toEqual({
      pages: [{ items: ["page-0"] }],
      pageParams: [0],
    });
  });

  it("treats initialData as having data, while a failing new key with keepPreviousData still toasts", async () => {
    const queryClient = createAppQueryClient();

    // initialData populates query.state.data immediately -> refetch failure is silent.
    await expect(
      queryClient.fetchQuery({
        queryKey: ["traces.hasTracingConfigured", { projectId: "proj_1" }],
        initialData: true,
        staleTime: 0,
        retry: false,
        queryFn: async () => {
          throw trpcServerError({
            code: "INTERNAL_SERVER_ERROR",
            httpStatus: 500,
            path: "traces.hasTracingConfigured",
          });
        },
      }),
    ).rejects.toThrow();

    expect(showErrorToastMock).not.toHaveBeenCalled();
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);

    // keepPreviousData/placeholderData only displays while status === "pending";
    // once a new key fails, TanStack Query clears placeholderData so no data
    // remains on screen and the failure must still toast.
    await queryClient.fetchQuery({
      queryKey: ["traces.all", { page: 0 }],
      queryFn: async () => ({ traces: [{ id: "t1" }] }),
      retry: false,
    });

    const observer = new QueryObserver(queryClient, {
      queryKey: ["traces.all", { page: 0 }],
      queryFn: async () => ({ traces: [{ id: "t1" }] }),
      placeholderData: keepPreviousData,
      retry: false,
    });
    const unsubscribe = observer.subscribe(() => {});
    expect(observer.getCurrentResult().data).toEqual({
      traces: [{ id: "t1" }],
    });

    observer.setOptions({
      queryKey: ["traces.all", { page: 1 }],
      queryFn: async () => {
        throw trpcServerError({
          code: "INTERNAL_SERVER_ERROR",
          httpStatus: 500,
          path: "traces.all",
        });
      },
      placeholderData: keepPreviousData,
      retry: false,
    });

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().isError).toBe(true);
    });
    unsubscribe();

    expect(observer.getCurrentResult().data).toBeUndefined();
    expect(showErrorToastMock).toHaveBeenCalledTimes(1);
    expect(lastToastCall().options?.id).toBe(`${QUERY_ERROR_TOAST_ID}-1`);
  });

  it("merges 3 quick query errors into one toast with Retry, refetches only active failed keys on Retry, and uses a fresh toast id if Retry fails fast", async () => {
    vi.useFakeTimers();
    const queryClient = createAppQueryClient();
    const shouldFail = { a: true, b: true, c: true };

    const makeQueryFn = (key: "a" | "b" | "c", path: string) =>
      vi.fn(async () => {
        if (shouldFail[key]) {
          throw trpcServerError({
            code: "INTERNAL_SERVER_ERROR",
            httpStatus: 500,
            path,
            message: `${path} failed`,
          });
        }
        return { ok: key };
      });

    const fnA = makeQueryFn("a", "TableViewPresets.getByTableName");
    const fnB = makeQueryFn("b", "batchExport.rowLimits");
    const fnC = makeQueryFn("c", "topics.filterOptions");

    // Mount active observers (matching React `useQuery` hooks on the current page).
    const unsubscribes = [
      new QueryObserver(queryClient, {
        queryKey: ["presets"],
        queryFn: fnA,
        retry: false,
      }).subscribe(() => {}),
      new QueryObserver(queryClient, {
        queryKey: ["rowLimits"],
        queryFn: fnB,
        retry: false,
      }).subscribe(() => {}),
      new QueryObserver(queryClient, {
        queryKey: ["topics"],
        queryFn: fnC,
        retry: false,
      }).subscribe(() => {}),
    ];
    await vi.runAllTimersAsync();

    // Every toast update within the batch targets the same Sonner toast id.
    const batch1ToastIds = new Set(
      showErrorToastMock.mock.calls.map(
        (call) => (call[7] as ShowErrorToastOptions | undefined)?.id,
      ),
    );
    expect(batch1ToastIds).toEqual(new Set([`${QUERY_ERROR_TOAST_ID}-1`]));

    const merged = lastToastCall();
    expect(merged.title).toBe("Some data on this page couldn't load");
    expect(merged.type).toBe("ERROR");
    expect(merged.path).toBeUndefined();
    expect(merged.options?.action?.label).toBe("Retry");

    // An unmounted (inactive) query that failed earlier must NOT be refetched by Retry.
    vi.advanceTimersByTime(QUERY_ERROR_MERGE_WINDOW_MS + 1);
    let shouldFailD = true;
    const fnD = vi.fn(async () => {
      if (shouldFailD) {
        throw trpcServerError({
          code: "INTERNAL_SERVER_ERROR",
          httpStatus: 500,
          path: "scores.all",
        });
      }
      return { ok: "d" };
    });
    const unsubD = new QueryObserver(queryClient, {
      queryKey: ["scores"],
      queryFn: fnD,
      retry: false,
    }).subscribe(() => {});
    await vi.runAllTimersAsync();
    unsubD();

    const stillMerged = lastToastCall();
    expect(stillMerged.title).toBe("Some data on this page couldn't load");
    expect(stillMerged.options?.id).toBe(`${QUERY_ERROR_TOAST_ID}-1`);

    // If Retry runs while one active query still fails fast, the new toast uses a fresh
    // id (avoiding Sonner's 200ms exit-animation collision) and isn't suppressed.
    shouldFail.b = false;
    shouldFail.c = false;
    shouldFailD = false;

    stillMerged.options?.action?.onClick();
    await vi.runAllTimersAsync();
    unsubscribes.forEach((unsub) => unsub());

    expect(fnA).toHaveBeenCalledTimes(2);
    expect(fnB).toHaveBeenCalledTimes(2);
    expect(fnC).toHaveBeenCalledTimes(2);
    expect(fnD).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData(["rowLimits"])).toEqual({ ok: "b" });
    expect(queryClient.getQueryData(["topics"])).toEqual({ ok: "c" });

    const postRetryToast = lastToastCall();
    expect(postRetryToast.title).toBe("Internal Server Error");
    expect(postRetryToast.path).toBe("TableViewPresets.getByTableName");
    expect(postRetryToast.options?.id).toBe(`${QUERY_ERROR_TOAST_ID}-2`);
  });

  it("does not merge the same single query failing twice, replaces single-error toast after 10s, and debounces repeats after dismissal", async () => {
    vi.useFakeTimers();
    const queryClient = createAppQueryClient();
    const errorA = trpcServerError({
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
      path: "traces.all",
    });
    const errorB = trpcServerError({
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
      path: "traces.countAll",
    });

    await Promise.allSettled([
      queryClient.fetchQuery({
        queryKey: ["traces.all"],
        queryFn: async () => {
          throw errorA;
        },
        retry: false,
      }),
    ]);
    expect(showErrorToastMock).toHaveBeenCalledTimes(1);
    expect(lastToastCall().options?.id).toBe(`${QUERY_ERROR_TOAST_ID}-1`);

    // Same query failing again within 10s stays a single toast (no duplicate, no merge).
    await queryClient.refetchQueries({ queryKey: ["traces.all"], exact: true });
    expect(showErrorToastMock).toHaveBeenCalledTimes(1);

    // After the 10s merge window elapses, a different query starts a fresh batch
    // with a new id and explicitly dismisses the stale single-error toast.
    vi.advanceTimersByTime(QUERY_ERROR_MERGE_WINDOW_MS + 1);
    await Promise.allSettled([
      queryClient.fetchQuery({
        queryKey: ["traces.countAll"],
        queryFn: async () => {
          throw errorB;
        },
        retry: false,
      }),
    ]);
    expect(showErrorToastMock).toHaveBeenCalledTimes(2);
    expect(lastToastCall().title).toBe("Internal Server Error");
    expect(lastToastCall().path).toBe("traces.countAll");
    expect(lastToastCall().options?.id).toBe(`${QUERY_ERROR_TOAST_ID}-2`);
    expect(lastToastCall().options?.replacesToastId).toBe(
      `${QUERY_ERROR_TOAST_ID}-1`,
    );

    // Dismissing clears the batch, but repeating the same path::status within
    // ERROR_DEBOUNCE_MS stays suppressed (e.g. polling/remount loops).
    lastToastCall().options?.onAfterDismiss?.();
    vi.advanceTimersByTime(1_000);
    await queryClient.refetchQueries({
      queryKey: ["traces.countAll"],
      exact: true,
    });
    expect(showErrorToastMock).toHaveBeenCalledTimes(2);

    // Once ERROR_DEBOUNCE_MS has passed, the query toasts again under a fresh id.
    vi.advanceTimersByTime(ERROR_DEBOUNCE_MS);
    await queryClient.refetchQueries({
      queryKey: ["traces.countAll"],
      exact: true,
    });
    expect(showErrorToastMock).toHaveBeenCalledTimes(3);
    expect(lastToastCall().title).toBe("Internal Server Error");
    expect(lastToastCall().path).toBe("traces.countAll");
    expect(lastToastCall().options?.id).toBe(`${QUERY_ERROR_TOAST_ID}-3`);
  });

  it("re-renders merged Retry with the outer wrapper key when an inner fetchQuery error is re-thrown after a batch merges", async () => {
    const queryClient = createAppQueryClient();
    let shouldFail = true;

    const innerFn = vi.fn(async () => {
      if (shouldFail) {
        throw trpcServerError({
          code: "UNPROCESSABLE_CONTENT",
          httpStatus: 422,
          path: "dashboard.executeQuery",
          message: "The query result is too large.",
        });
      }
      return { rows: [1] };
    });

    // 1. Another query fails first, opening a batch.
    await Promise.allSettled([
      queryClient.fetchQuery({
        queryKey: ["topics.filterOptions"],
        retry: false,
        queryFn: async () => {
          throw trpcServerError({
            code: "INTERNAL_SERVER_ERROR",
            httpStatus: 500,
            path: "topics.filterOptions",
          });
        },
      }),
    ]);

    // 2. Active outer query wraps an inner fetchQuery that fails and re-throws
    // the exact same error: inner triggers merge, outer adopts it and refreshes Retry.
    const outerObserver = new QueryObserver(queryClient, {
      queryKey: ["dashboard.outer"],
      retry: false,
      queryFn: () =>
        queryClient.fetchQuery({
          queryKey: ["dashboard.inner"],
          retry: false,
          queryFn: innerFn,
        }),
    });
    const unsubscribe = outerObserver.subscribe(() => {});
    await vi.waitFor(() => {
      expect(outerObserver.getCurrentResult().isError).toBe(true);
    });

    expect(lastToastCall().title).toBe("Some data on this page couldn't load");

    shouldFail = false;
    lastToastCall().options?.action?.onClick();
    await vi.waitFor(() => {
      expect(outerObserver.getCurrentResult().data).toEqual({ rows: [1] });
    });
    unsubscribe();
  });

  it("starts a fresh toast batch after route navigation and handles primitive rejections safely", async () => {
    const queryClient = createAppQueryClient();
    let currentPathname = "/project/p1/traces";
    vi.stubGlobal("window", {
      location: {
        get pathname() {
          return currentPathname;
        },
      },
    });

    try {
      await Promise.allSettled([
        queryClient.fetchQuery({
          queryKey: ["q1"],
          retry: false,
          queryFn: async () => {
            throw trpcServerError({
              code: "INTERNAL_SERVER_ERROR",
              httpStatus: 500,
              path: "traces.all",
            });
          },
        }),
        queryClient.fetchQuery({
          queryKey: ["q2"],
          retry: false,
          queryFn: async () => {
            throw trpcServerError({
              code: "INTERNAL_SERVER_ERROR",
              httpStatus: 500,
              path: "scores.all",
            });
          },
        }),
      ]);
      expect(lastToastCall().title).toBe(
        "Some data on this page couldn't load",
      );
      expect(lastToastCall().options?.id).toBe(`${QUERY_ERROR_TOAST_ID}-1`);

      // Navigating to another page starts a fresh batch replacing the stale toast,
      // and a primitive rejection still produces an error toast without throwing.
      currentPathname = "/project/p1/prompts";
      const primitiveRejection = "unexpected string error" as unknown as Error;
      await expect(
        queryClient.fetchQuery({
          queryKey: ["primitive-rejection"],
          retry: false,
          queryFn: () =>
            new Promise<never>((_resolve, reject) => {
              reject(primitiveRejection);
            }),
        }),
      ).rejects.toBe(primitiveRejection);

      expect(lastToastCall().title).toBe("Unexpected Error");
      expect(lastToastCall().options?.id).toBe(`${QUERY_ERROR_TOAST_ID}-2`);
      expect(lastToastCall().options?.replacesToastId).toBe(
        `${QUERY_ERROR_TOAST_ID}-1`,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("leaves mutation error toasts unchanged and independent of the query pile-up guard", async () => {
    const queryClient = createAppQueryClient();
    const queryError = trpcServerError({
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
      path: "traces.all",
    });
    const mutationError = trpcServerError({
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
      path: "prompts.create",
      message: "Could not save prompt",
    });

    await Promise.allSettled([
      queryClient.fetchQuery({
        queryKey: ["traces.all"],
        queryFn: async () => {
          throw queryError;
        },
        retry: false,
      }),
    ]);

    const mutation = queryClient.getMutationCache().build(queryClient, {
      ...queryClient.getDefaultOptions().mutations,
      mutationFn: async () => {
        throw mutationError;
      },
    });
    await expect(mutation.execute(undefined)).rejects.toBe(mutationError);

    expect(showErrorToastMock).toHaveBeenCalledTimes(2);
    const mutationToast = lastToastCall();
    expect(mutationToast.title).toBe("Internal Server Error");
    expect(mutationToast.path).toBe("prompts.create");
    expect(mutationToast.options).toBeUndefined();
  });

  it("respects meta.silentHttpCodes, meta.silentAllErrors, and network connectivity errors", async () => {
    const queryClient = createAppQueryClient();

    await Promise.allSettled([
      queryClient.fetchQuery({
        queryKey: ["silenced-404"],
        meta: { silentHttpCodes: [404] },
        retry: false,
        queryFn: async () => {
          throw trpcServerError({
            code: "NOT_FOUND",
            httpStatus: 404,
            path: "traces.byId",
          });
        },
      }),
      queryClient.fetchQuery({
        queryKey: ["silenced-all"],
        meta: { silentAllErrors: true },
        retry: false,
        queryFn: async () => {
          throw trpcServerError({
            code: "INTERNAL_SERVER_ERROR",
            httpStatus: 500,
            path: "events.all",
          });
        },
      }),
      queryClient.fetchQuery({
        queryKey: ["offline"],
        retry: false,
        queryFn: async () => {
          throw TRPCClientError.from(new TypeError("Failed to fetch"));
        },
      }),
    ]);

    expect(showErrorToastMock).not.toHaveBeenCalled();

    // A single unsilenced error afterward should NOT merge with the silenced ones.
    await Promise.allSettled([
      queryClient.fetchQuery({
        queryKey: ["unsilenced"],
        retry: false,
        queryFn: async () => {
          throw trpcServerError({
            code: "INTERNAL_SERVER_ERROR",
            httpStatus: 500,
            path: "traces.countAll",
          });
        },
      }),
    ]);

    expect(showErrorToastMock).toHaveBeenCalledTimes(1);
    expect(lastToastCall().title).toBe("Internal Server Error");
    expect(lastToastCall().path).toBe("traces.countAll");
  });
});
