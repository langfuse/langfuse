import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import type { Span } from "@opentelemetry/api";
import * as z from "zod";

vi.mock("@/src/features/posthog-analytics/server/backendActivity", () => ({
  recordBackendActivity: vi.fn().mockResolvedValue(undefined),
}));

import {
  createInnerTRPCContext,
  createTRPCRouter,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

const router = createTRPCRouter({
  project: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .query(() => ({ ok: true })),
});

const session = createSession({
  user: {
    email: "user@example.com",
    name: "Example User",
    featureFlags: testFeatureFlags({ templateFlag: false }),
  },
  organizations: [
    {
      id: "org-1",
      role: "MEMBER",
      name: "Example Organization",
      projects: [{ id: "project-1", name: "Example Project" }],
    },
  ],
});

const createRequestSpan = () =>
  ({ setAttribute: vi.fn() }) as unknown as Span & {
    setAttribute: ReturnType<typeof vi.fn>;
  };

describe("request span project tagging", () => {
  it("tags the request span with the authorized project, org and plan", async () => {
    const requestSpan = createRequestSpan();
    const caller = router.createCaller(
      createInnerTRPCContext({ session, headers: {}, requestSpan }),
    );

    await expect(caller.project({ projectId: "project-1" })).resolves.toEqual({
      ok: true,
    });

    expect(requestSpan.setAttribute).toHaveBeenCalledWith(
      "langfuse.project.id",
      "project-1",
    );
    expect(requestSpan.setAttribute).toHaveBeenCalledWith(
      "langfuse.org.id",
      "org-1",
    );
    expect(requestSpan.setAttribute).toHaveBeenCalledWith(
      "langfuse.org.plan",
      "cloud:hobby",
    );
  });

  it("does not tag a project the user is not a member of", async () => {
    const requestSpan = createRequestSpan();
    const caller = router.createCaller(
      createInnerTRPCContext({ session, headers: {}, requestSpan }),
    );

    await expect(
      caller.project({ projectId: "project-other" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    expect(requestSpan.setAttribute).not.toHaveBeenCalled();
  });
});
