vi.mock("@langfuse/shared/src/server", async () => ({
  ...(await vi.importActual("@langfuse/shared/src/server")),
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
  traceException: vi.fn(),
}));

import { TRPCError } from "@trpc/server";
import { traceException } from "@langfuse/shared/src/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { reportTRPCError } from "@/src/server/utils/trpc-utils";
import {
  createInnerTRPCContext,
  createTRPCRouter,
  protectedProcedureWithoutTracing,
} from "@/src/server/api/trpc";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

describe("tRPC SERVICE_UNAVAILABLE over HTTP", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps an intentional SERVICE_UNAVAILABLE message and still traces it", async () => {
    const router = createTRPCRouter({
      failing: protectedProcedureWithoutTracing.query(() => {
        throw new TRPCError({
          code: "SERVICE_UNAVAILABLE",
          message: "The scheduler is unavailable. Try again later.",
        });
      }),
    });
    const res = await fetchRequestHandler({
      endpoint: "/api/trpc",
      req: new Request("http://localhost/api/trpc/failing"),
      router,
      createContext: () =>
        createInnerTRPCContext({
          session: createSession(),
          headers: {},
        }),
      onError: reportTRPCError,
    });
    const body = await res.text();

    expect(res.status).toBe(503);
    expect(body).toContain("The scheduler is unavailable. Try again later.");
    expect(body).not.toContain("Internal error");
    expect(traceException).toHaveBeenCalledTimes(1);
  });
});
