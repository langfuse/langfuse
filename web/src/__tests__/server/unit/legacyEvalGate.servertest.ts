import { InvalidRequestError } from "@langfuse/shared";
import { env } from "@/src/env.mjs";
import { assertCanUpdateLegacyEvalJob } from "@/src/features/evals/server/legacyEvalGate";
import { isNewLegacyEvalAllowed } from "@/src/features/evals/utils/legacyEvalGate";

describe("isNewLegacyEvalAllowed", () => {
  it("blocks new legacy evals in events_only mode", () => {
    expect(
      isNewLegacyEvalAllowed({
        v4WriteMode: "events_only",
        isLangfuseCloud: false,
        isForceV3Project: false,
      }),
    ).toBe(false);
  });

  it("blocks new legacy evals on Cloud in dual mode", () => {
    expect(
      isNewLegacyEvalAllowed({
        v4WriteMode: "dual",
        isLangfuseCloud: true,
        isForceV3Project: false,
      }),
    ).toBe(false);
  });

  it("allows new legacy evals on self-hosted dual and legacy modes", () => {
    expect(
      isNewLegacyEvalAllowed({
        v4WriteMode: "dual",
        isLangfuseCloud: false,
        isForceV3Project: false,
      }),
    ).toBe(true);
    expect(
      isNewLegacyEvalAllowed({
        v4WriteMode: "legacy",
        isLangfuseCloud: false,
        isForceV3Project: false,
      }),
    ).toBe(true);
  });

  it("allows new legacy evals for forced-v3 projects while legacy writes exist", () => {
    for (const v4WriteMode of ["dual", "legacy"] as const) {
      expect(
        isNewLegacyEvalAllowed({
          v4WriteMode,
          isLangfuseCloud: true,
          isForceV3Project: true,
        }),
      ).toBe(true);
    }
  });

  it("blocks forced-v3 projects in events_only mode", () => {
    expect(
      isNewLegacyEvalAllowed({
        v4WriteMode: "events_only",
        isLangfuseCloud: true,
        isForceV3Project: true,
      }),
    ).toBe(false);
  });
});

describe("assertCanUpdateLegacyEvalJob", () => {
  const originalEnv = {
    LANGFUSE_MIGRATION_V4_WRITE_MODE: env.LANGFUSE_MIGRATION_V4_WRITE_MODE,
    NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
  };

  afterEach(() => {
    Object.assign(env, originalEnv);
  });

  it.each([
    { writeMode: "legacy", cloudRegion: undefined, canEdit: true },
    { writeMode: "dual", cloudRegion: undefined, canEdit: true },
    { writeMode: "dual", cloudRegion: "EU", canEdit: false },
    { writeMode: "events_only", cloudRegion: undefined, canEdit: false },
  ] as const)(
    "always allows pausing, and edits or re-activation only where legacy creation is allowed ($writeMode, region $cloudRegion)",
    ({ writeMode, cloudRegion, canEdit }) => {
      Object.assign(env, {
        LANGFUSE_MIGRATION_V4_WRITE_MODE: writeMode,
        NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: cloudRegion,
      });
      const update = (config: Record<string, unknown>) => () =>
        assertCanUpdateLegacyEvalJob({
          projectId: "project-without-force-v3",
          target: "trace",
          update: config,
        });

      expect(update({ status: "INACTIVE" })).not.toThrow();
      for (const config of [
        { status: "ACTIVE" },
        { scoreName: "renamed" },
        { status: "INACTIVE", sampling: 0.5 },
      ]) {
        if (canEdit) {
          expect(update(config)).not.toThrow();
        } else {
          expect(update(config)).toThrow(InvalidRequestError);
        }
      }
    },
  );
});
