import type { Session } from "next-auth";
import { prisma, Prisma } from "@langfuse/shared/src/db";
import { mixpanelIntegrationRouter } from "@/src/features/mixpanel-integration/mixpanel-integration-router";
import {
  createInnerTRPCContext,
  createTRPCRouter,
} from "@/src/server/api/trpc";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";
import {
  LEGACY_ANALYTICS_EXPORTER_CUTOFF,
  LEGACY_EXPORT_PROJECT_CUTOFF,
  LEGACY_BLOB_EXPORTER_CUTOFF,
} from "@langfuse/shared";
import { decrypt } from "@langfuse/shared/encryption";
import { env } from "@/src/env.mjs";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

const testRouter = createTRPCRouter({
  mixpanelIntegration: mixpanelIntegrationRouter,
});

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const PRE_CUTOFF = new Date(
  LEGACY_EXPORT_PROJECT_CUTOFF.getTime() - MS_PER_DAY,
);
const POST_CUTOFF = new Date(
  LEGACY_EXPORT_PROJECT_CUTOFF.getTime() + MS_PER_DAY,
);
// Row ages derive from the cutoff constants, never from literals, so the
// NEXT_PUBLIC_LANGFUSE_*_CUTOFF dev overrides cannot fail the suite.
const ROW_PRE_ANALYTICS_CUTOFF = new Date(
  LEGACY_ANALYTICS_EXPORTER_CUTOFF.getTime() - MS_PER_DAY,
);
const ROW_POST_ANALYTICS_CUTOFF = new Date(
  LEGACY_ANALYTICS_EXPORTER_CUTOFF.getTime() + MS_PER_DAY,
);
// Grandfathered under BOTH exporter cutoffs, so the pre-flight assert provably
// cannot be what rejects — only the in-transaction backstop can.
const RACED_PREFLIGHT_CREATED_AT = new Date(
  Math.min(
    LEGACY_ANALYTICS_EXPORTER_CUTOFF.getTime(),
    LEGACY_BLOB_EXPORTER_CUTOFF.getTime(),
  ) -
    30 * MS_PER_DAY,
);

const buildSession = (orgId: string, projectId: string): Session =>
  createSession({
    organizations: [
      {
        id: orgId,
        role: "OWNER",
        projects: [{ id: projectId, role: "ADMIN", retentionDays: null }],
      },
    ],
  });

describe("Mixpanel Integration delete", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns NOT_FOUND when the integration is already absent", async () => {
    const { project, orgId } = await createOrgProjectAndApiKey();
    const ctx = createInnerTRPCContext({
      session: buildSession(orgId, project.id),
      headers: {},
    });
    const caller = testRouter.createCaller({ ...ctx, prisma });

    vi.spyOn(prisma.mixpanelIntegration, "delete").mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError(
        "Record to delete does not exist.",
        {
          code: "P2025",
          clientVersion: "test",
        },
      ),
    );

    await expect(
      caller.mixpanelIntegration.delete({ projectId: project.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("Mixpanel Integration legacy export source cutoff gate", () => {
  const originalEncryptionKey = process.env.ENCRYPTION_KEY;

  beforeAll(() => {
    process.env.ENCRYPTION_KEY =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  });

  afterAll(() => {
    process.env.ENCRYPTION_KEY = originalEncryptionKey;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const baseConfig = {
    mixpanelRegion: "api" as const,
    mixpanelProjectToken: "test_token_12345",
    enabled: true,
  };

  const prepare = async () => {
    const { project, orgId } = await createOrgProjectAndApiKey();
    const ctx = createInnerTRPCContext({
      session: buildSession(orgId, project.id),
      headers: {},
    });
    const caller = testRouter.createCaller({ ...ctx, prisma });
    return { project, caller };
  };

  // A pre-cutoff project no longer buys a *new* integration the right to a
  // legacy source. Existing integrations stay grandfathered — see
  // "Cloud new-integration enriched pin" below.
  it("Cloud + pre-cutoff project + legacy source on create → BAD_REQUEST", async () => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "us";
    try {
      const { caller, project } = await prepare();
      await prisma.project.update({
        where: { id: project.id },
        data: { createdAt: PRE_CUTOFF },
      });
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "TRACES_OBSERVATIONS" as const,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    } finally {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
    }
  });

  it("Cloud + post-cutoff project + legacy source → BAD_REQUEST", async () => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "us";
    try {
      const { caller, project } = await prepare();
      await prisma.project.update({
        where: { id: project.id },
        data: { createdAt: POST_CUTOFF },
      });
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "TRACES_OBSERVATIONS" as const,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    } finally {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
    }
  });

  it("Cloud + post-cutoff project + TRACES_OBSERVATIONS_EVENTS → BAD_REQUEST", async () => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "us";
    try {
      const { caller, project } = await prepare();
      await prisma.project.update({
        where: { id: project.id },
        data: { createdAt: POST_CUTOFF },
      });
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "TRACES_OBSERVATIONS_EVENTS" as const,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    } finally {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
    }
  });

  it("Cloud + post-cutoff project + EVENTS → allow", async () => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "us";
    try {
      const { caller, project } = await prepare();
      await prisma.project.update({
        where: { id: project.id },
        data: { createdAt: POST_CUTOFF },
      });
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "EVENTS" as const,
        }),
      ).resolves.not.toThrow();
    } finally {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
    }
  });

  it("self-hosted + post-cutoff project + legacy source → allow (bypass)", async () => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
    try {
      const { caller, project } = await prepare();
      await prisma.project.update({
        where: { id: project.id },
        data: { createdAt: POST_CUTOFF },
      });
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "TRACES_OBSERVATIONS" as const,
        }),
      ).resolves.not.toThrow();
    } finally {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
    }
  });

  // The events_only write mode no longer writes the v3 tables, so legacy sources
  // are refused by data capability, independent of Cloud date cutoffs.
  describe("events_only write-mode gate", () => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    const originalWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;

    beforeEach(() => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "events_only";
    });

    afterEach(() => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = originalWriteMode;
    });

    it("self-hosted + events_only + legacy source → BAD_REQUEST", async () => {
      const { caller, project } = await prepare();
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "TRACES_OBSERVATIONS" as const,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    it("self-hosted + events_only + EVENTS → allow", async () => {
      const { caller, project } = await prepare();
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "EVENTS" as const,
        }),
      ).resolves.not.toThrow();
    });

    it("get returns a null config when the project has no integration", async () => {
      const { caller, project } = await prepare();
      const result = await caller.mixpanelIntegration.get({
        projectId: project.id,
      });
      expect(result.config).toBeNull();
    });
  });

  // The active write mode is the only input to export-source availability.
  // The V4 frontend preview flag and the per-user beta opt-in no longer
  // participate, which makes two previously-unreachable combinations behave.
  describe("enriched export sources follow the write mode alone", () => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    const originalWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
    const originalPreview = env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN;

    beforeEach(() => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
    });

    afterEach(() => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = originalWriteMode;
      (env as any).LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN = originalPreview;
    });

    // dual writes enriched rows, so the source works — it was hidden only
    // because the frontend preview flag was off.
    it("dual + preview opt-in disabled → EVENTS accepted", async () => {
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";
      (env as any).LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN = "false";
      const { caller, project } = await prepare();
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "EVENTS" as const,
        }),
      ).resolves.not.toThrow();
    });

    it("dual + preview opt-in disabled → TRACES_OBSERVATIONS_EVENTS accepted", async () => {
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";
      (env as any).LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN = "false";
      const { caller, project } = await prepare();
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "TRACES_OBSERVATIONS_EVENTS" as const,
        }),
      ).resolves.not.toThrow();
    });

    // legacy writes no enriched rows: accepting the source here only defers
    // the failure to export time.
    it("legacy + preview opt-in enabled → EVENTS rejected", async () => {
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";
      (env as any).LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN = "true";
      const { caller, project } = await prepare();
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "EVENTS" as const,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    it("legacy + preview opt-in enabled → TRACES_OBSERVATIONS_EVENTS rejected", async () => {
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";
      (env as any).LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN = "true";
      const { caller, project } = await prepare();
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "TRACES_OBSERVATIONS_EVENTS" as const,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    it("legacy → TRACES_OBSERVATIONS accepted", async () => {
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";
      const { caller, project } = await prepare();
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "TRACES_OBSERVATIONS" as const,
        }),
      ).resolves.not.toThrow();
    });

    // The write mode is server-only, so the settings page can only learn it
    // from this response.
    it.each(["legacy", "dual", "events_only"] as const)(
      "get returns the active write mode %s, independent of the preview opt-in",
      async (writeMode) => {
        (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = writeMode;
        (env as any).LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN = "false";
        const { caller, project } = await prepare();
        const result = await caller.mixpanelIntegration.get({
          projectId: project.id,
        });
        expect(result.writeMode).toBe(writeMode);
      },
    );
  });

  // Review: the form schema's zod default must not be injected into
  // partial updates — an omitted exportSource preserves the persisted value
  // (capability-checked only), and CREATE picks an explicit, validated default.
  describe("Mixpanel partial updates and create defaults", () => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    const originalWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;

    beforeEach(() => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";
    });

    afterEach(() => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = originalWriteMode;
    });

    it("update omitting exportSource preserves a persisted EVENTS value (dual)", async () => {
      const { caller, project } = await prepare();
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
        exportSource: "EVENTS" as const,
      });
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
        enabled: false,
      });
      const result = await caller.mixpanelIntegration.get({
        projectId: project.id,
      });
      expect(result.config?.exportSource).toBe("EVENTS");
      expect(result.config?.enabled).toBe(false);
    });

    it("update omitting exportSource succeeds on events_only with persisted EVENTS", async () => {
      const { caller, project } = await prepare();
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
        exportSource: "EVENTS" as const,
      });
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "events_only";
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          enabled: false,
        }),
      ).resolves.not.toThrow();
      const result = await caller.mixpanelIntegration.get({
        projectId: project.id,
      });
      expect(result.config?.exportSource).toBe("EVENTS");
    });

    // Router default for an omitted exportSource comes from the shared policy's
    // defaultExportSource, the same rule the settings page uses: enriched
    // wherever the deployment writes it. Previously the router defaulted to
    // TRACES_OBSERVATIONS here while the page offered EVENTS.
    it("create without exportSource defaults to EVENTS on dual", async () => {
      const { caller, project } = await prepare();
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
      });
      const result = await caller.mixpanelIntegration.get({
        projectId: project.id,
      });
      expect(result.config?.exportSource).toBe("EVENTS");
    });

    it("create without exportSource defaults to TRACES_OBSERVATIONS on legacy", async () => {
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";
      const { caller, project } = await prepare();
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
      });
      const result = await caller.mixpanelIntegration.get({
        projectId: project.id,
      });
      expect(result.config?.exportSource).toBe("TRACES_OBSERVATIONS");
    });

    it("Cloud + post-cutoff project + create without exportSource → persists EVENTS", async () => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "us";
      const { caller, project } = await prepare();
      await prisma.project.update({
        where: { id: project.id },
        data: { createdAt: POST_CUTOFF },
      });
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
      });
      const result = await caller.mixpanelIntegration.get({
        projectId: project.id,
      });
      expect(result.config?.exportSource).toBe("EVENTS");
    });

    it("raced delete between read and write: mis-created legacy row is rolled back (post-cutoff Cloud)", async () => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "us";
      const { caller, project } = await prepare();
      await prisma.project.update({
        where: { id: project.id },
        data: { createdAt: POST_CUTOFF },
      });
      // Simulate the TOCTOU: the pre-flight read sees a row that a concurrent
      // delete removes before the upsert, flipping it into a CREATE carrying
      // the legacy default. The in-transaction backstop must roll it back.
      const spy = vi
        .spyOn(prisma.mixpanelIntegration, "findUnique")
        .mockResolvedValueOnce({
          exportSource: "TRACES_OBSERVATIONS",
          createdAt: new Date("2026-01-01T00:00:00Z"),
        } as never);
      try {
        await expect(
          caller.mixpanelIntegration.update({
            projectId: project.id,
            ...baseConfig,
          }),
        ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      } finally {
        spy.mockRestore();
      }
      // Transaction rolled back: nothing was persisted.
      expect(
        await prisma.mixpanelIntegration.findUnique({
          where: { projectId: project.id },
        }),
      ).toBeNull();
    });

    // Both raced-CREATE cases below share one shape and differ only in whether
    // the caller sent an explicit exportSource. That difference is the point:
    // the real settings form always sends one (it lives in the form's
    // defaultValues and onSubmit spreads every value), so a backstop that only
    // runs when the field is omitted never runs in production.
    const expectRacedCreateRejected = async (
      extraInput: { exportSource?: "TRACES_OBSERVATIONS" } = {},
    ) => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "us";
      const { caller, project } = await prepare();
      // Pre-cutoff project, so the project-level gate cannot fire either.
      await prisma.project.update({
        where: { id: project.id },
        data: { createdAt: PRE_CUTOFF },
      });
      // The pre-flight read sees a grandfathered row and allows the legacy
      // source; the DB holds no row, so the upsert lands as a CREATE. Reusing
      // the stale createdAt, or skipping the backstop, persists a legacy row.
      const spy = vi
        .spyOn(prisma.mixpanelIntegration, "findUnique")
        .mockResolvedValueOnce({
          exportSource: "TRACES_OBSERVATIONS",
          createdAt: RACED_PREFLIGHT_CREATED_AT,
        } as never);
      try {
        await expect(
          caller.mixpanelIntegration.update({
            projectId: project.id,
            ...baseConfig,
            ...extraInput,
          }),
        ).rejects.toMatchObject({
          code: "BAD_REQUEST",
          // Pins the cutoff path: an unrelated BAD_REQUEST (credentials,
          // validation) must not satisfy this test.
          message: expect.stringContaining("created on or after"),
        });
      } finally {
        spy.mockRestore();
      }
      expect(
        await prisma.mixpanelIntegration.findUnique({
          where: { projectId: project.id },
        }),
      ).toBeNull();
    };

    it("raced delete with the source omitted: the backstop re-validates as a brand-new row, not the stale pre-flight row", async () => {
      await expectRacedCreateRejected();
    });

    it("raced delete with the source explicitly present: the backstop still re-validates as a brand-new row", async () => {
      await expectRacedCreateRejected({
        exportSource: "TRACES_OBSERVATIONS",
      });
    });

    it("create without exportSource defaults to EVENTS on events_only", async () => {
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "events_only";
      const { caller, project } = await prepare();
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
      });
      const result = await caller.mixpanelIntegration.get({
        projectId: project.id,
      });
      expect(result.config?.exportSource).toBe("EVENTS");
    });
  });

  // New Cloud integrations land on the enriched events source and cannot be
  // moved off it. Rows created before the analytics exporter cutoff are
  // grandfathered: they keep their legacy source and may opt into enriched, but
  // are never rewritten behind the user's back. Self-hosted is exempt — the
  // create defaults above still pass unchanged.
  describe("Cloud new-integration enriched pin", () => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    const originalWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;

    beforeEach(() => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "us";
      // dual keeps legacy writes active, so any rejection below comes from the
      // Cloud cutoff rather than the write-mode capability gate.
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";
    });

    afterEach(() => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = originalWriteMode;
    });

    // Pre-cutoff project so the only Cloud gate in play is the
    // integration-level one.
    const prepareOldProject = async () => {
      const { caller, project } = await prepare();
      await prisma.project.update({
        where: { id: project.id },
        data: { createdAt: PRE_CUTOFF },
      });
      return { caller, project };
    };

    // Seeds a legacy row of a chosen age: created while self-hosted (where
    // legacy is still selectable), then backdated.
    const seedLegacyRow = async (
      caller: Awaited<ReturnType<typeof prepare>>["caller"],
      projectId: string,
      createdAt: Date,
      exportSource: "TRACES_OBSERVATIONS" | "EVENTS" = "TRACES_OBSERVATIONS",
    ) => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
      try {
        await caller.mixpanelIntegration.update({
          projectId,
          ...baseConfig,
          exportSource,
        });
      } finally {
        (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "us";
      }
      await prisma.mixpanelIntegration.update({
        where: { projectId },
        data: { createdAt },
      });
    };

    it("create with no existing row persists EVENTS", async () => {
      const { caller, project } = await prepareOldProject();
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
      });
      const result = await caller.mixpanelIntegration.get({
        projectId: project.id,
      });
      expect(result.config?.exportSource).toBe("EVENTS");
    });

    it("pre-cutoff row with a persisted legacy source: omitted source is preserved, not rewritten", async () => {
      const { caller, project } = await prepareOldProject();
      await seedLegacyRow(caller, project.id, ROW_PRE_ANALYTICS_CUTOFF);
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          enabled: false,
        }),
      ).resolves.not.toThrow();
      const result = await caller.mixpanelIntegration.get({
        projectId: project.id,
      });
      expect(result.config?.exportSource).toBe("TRACES_OBSERVATIONS");
      expect(result.config?.enabled).toBe(false);
    });

    it("pre-cutoff row may re-assert legacy, opt into enriched, and switch back", async () => {
      // The gate keys on the row's creation date, not its current source, so
      // trying enriched must not be a one-way door: someone evaluating it needs
      // to be able to back out while legacy still exists. The row also predates
      // the analytics cutoff while postdating the blob one, so this catches an
      // adapter that forwards the blob cutoff by mistake.
      const { caller, project } = await prepareOldProject();
      await seedLegacyRow(caller, project.id, ROW_PRE_ANALYTICS_CUTOFF);
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "TRACES_OBSERVATIONS" as const,
        }),
      ).resolves.not.toThrow();
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
        exportSource: "EVENTS" as const,
      });
      expect(
        (await caller.mixpanelIntegration.get({ projectId: project.id })).config
          ?.exportSource,
      ).toBe("EVENTS");
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
        exportSource: "TRACES_OBSERVATIONS" as const,
      });
      expect(
        (await caller.mixpanelIntegration.get({ projectId: project.id })).config
          ?.exportSource,
      ).toBe("TRACES_OBSERVATIONS");
    });

    it("post-cutoff row requesting a legacy source → BAD_REQUEST", async () => {
      const { caller, project } = await prepareOldProject();
      await seedLegacyRow(
        caller,
        project.id,
        ROW_POST_ANALYTICS_CUTOFF,
        "EVENTS",
      );
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          exportSource: "TRACES_OBSERVATIONS" as const,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      const result = await caller.mixpanelIntegration.get({
        projectId: project.id,
      });
      expect(result.config?.exportSource).toBe("EVENTS");
    });
  });

  // The credential is write-only — get returns only a masked
  // display value; a blank token on update keeps the persisted encrypted value.
  describe("Mixpanel credential masking", () => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    const originalWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;

    beforeEach(() => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";
    });

    afterEach(() => {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = originalWriteMode;
    });

    it("get returns a masked display value, never the plaintext token", async () => {
      const { caller, project } = await prepare();
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
      });
      const result = await caller.mixpanelIntegration.get({
        projectId: project.id,
      });
      expect(result.config).not.toHaveProperty("mixpanelProjectToken");
      // Last-4-only: leading characters of the token are real secret material.
      expect(result.config?.mixpanelProjectTokenDisplay).toBe(
        "..." + baseConfig.mixpanelProjectToken.slice(-4),
      );
      expect(JSON.stringify(result)).not.toContain(
        baseConfig.mixpanelProjectToken,
      );
    });

    it("update with a blank token keeps the existing credential", async () => {
      const { caller, project } = await prepare();
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
      });
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
        mixpanelProjectToken: "",
        enabled: false,
      });
      const row = await prisma.mixpanelIntegration.findUniqueOrThrow({
        where: { projectId: project.id },
      });
      expect(decrypt(row.encryptedMixpanelProjectToken)).toBe(
        baseConfig.mixpanelProjectToken,
      );
      expect(row.enabled).toBe(false);
    });

    it("create with a blank token → BAD_REQUEST", async () => {
      const { caller, project } = await prepare();
      await expect(
        caller.mixpanelIntegration.update({
          projectId: project.id,
          ...baseConfig,
          mixpanelProjectToken: "",
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    it("audit log rows of update and delete contain neither the submitted token nor its ciphertext", async () => {
      // Unlicensed self-hosted instances persist no audit log rows.
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "us";
      const { caller, project } = await prepare();
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
      });
      const { encryptedMixpanelProjectToken } =
        await prisma.mixpanelIntegration.findUniqueOrThrow({
          where: { projectId: project.id },
        });
      await caller.mixpanelIntegration.update({
        projectId: project.id,
        ...baseConfig,
        mixpanelProjectToken: "",
        enabled: false,
      });
      await caller.mixpanelIntegration.delete({ projectId: project.id });

      const rows = await prisma.auditLog.findMany({
        where: { projectId: project.id, resourceType: "mixpanelIntegration" },
        orderBy: { createdAt: "asc" },
      });
      expect(rows.map((row) => row.action)).toEqual([
        "update",
        "update",
        "delete",
      ]);
      expect(
        rows.map((row) => JSON.parse(row.after ?? "null")?.request ?? null),
      ).toEqual([
        { projectTokenProvided: true },
        { projectTokenProvided: false },
        null,
      ]);
      for (const row of rows) {
        const serialized = JSON.stringify(row);
        expect(serialized).not.toContain(baseConfig.mixpanelProjectToken);
        expect(serialized).not.toContain(encryptedMixpanelProjectToken);
      }
    });
  });
});
