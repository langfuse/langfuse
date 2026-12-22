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

import * as z from "zod";
import { traceException } from "@langfuse/shared/src/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { reportTRPCError } from "@/src/server/utils/trpc-utils";
import {
  createInnerTRPCContext,
  createTRPCRouter,
  protectedProcedureWithoutTracing,
} from "@/src/server/api/trpc";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

describe("tRPC input deserialization over HTTP", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects a superjson payload that targets a reserved key with a 400", async () => {
    const router = createTRPCRouter({
      echo: protectedProcedureWithoutTracing
        .input(z.object({ value: z.unknown() }))
        .query(({ input }) => input),
    });
    const input =
      '{"json":{"value":{"__proto__":"2020-01-01T00:00:00.000Z"}},' +
      '"meta":{"values":{"value.__proto__":["Date"]}}}';

    const res = await fetchRequestHandler({
      endpoint: "/api/trpc",
      req: new Request(
        `http://localhost/api/trpc/echo?input=${encodeURIComponent(input)}`,
      ),
      router,
      createContext: () =>
        createInnerTRPCContext({
          session: createSession(),
          headers: {},
        }),
      onError: reportTRPCError,
    });
    const body = await res.text();

    expect(res.status).toBe(400);
    expect(body).toContain(
      'Invalid input: property \\"__proto__\\" is not allowed (reserved key)',
    );
    expect(traceException).not.toHaveBeenCalled();
  });
});
