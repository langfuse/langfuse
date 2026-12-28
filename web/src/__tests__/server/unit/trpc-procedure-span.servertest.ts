import * as z from "zod";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import {
  createInnerTRPCContext,
  createTRPCRouter,
  publicProcedure,
} from "@/src/server/api/trpc";

const finishedSpans = new InMemorySpanExporter();

describe("tRPC procedure span", () => {
  beforeAll(() => {
    trace.setGlobalTracerProvider(
      new BasicTracerProvider({
        spanProcessors: [new SimpleSpanProcessor(finishedSpans)],
      }),
    );
  });

  afterAll(() => {
    trace.disable();
  });

  it("records path, type and outcome but never the input or result", async () => {
    const secret = "s3cr3t-access-key";
    const router = createTRPCRouter({
      echo: publicProcedure
        .input(z.object({ secretAccessKey: z.string() }))
        .query(({ input }) => ({ echoed: input.secretAccessKey })),
    });
    const input = JSON.stringify({ json: { secretAccessKey: secret } });

    const res = await fetchRequestHandler({
      endpoint: "/api/trpc",
      req: new Request(
        `http://localhost/api/trpc/echo?input=${encodeURIComponent(input)}`,
      ),
      router,
      createContext: () =>
        createInnerTRPCContext({ session: null, headers: {} }),
    });
    expect(await res.text()).toContain(secret);

    const span = finishedSpans
      .getFinishedSpans()
      .find((s) => s.attributes.path === "echo");
    expect(span?.instrumentationScope.name).toBe("langfuse-trpc");
    expect(span?.name).toBe("TRPC query");
    expect(span?.attributes).toEqual({ path: "echo", type: "query", ok: true });
  });
});
