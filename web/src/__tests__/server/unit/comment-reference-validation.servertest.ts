import { LangfuseNotFoundError } from "@langfuse/shared";
import { validateCommentReferenceObject } from "@/src/features/comments/validateCommentReferenceObject";

const mocks = vi.hoisted(() => ({
  checkObservationExists: vi.fn(),
  getObservationIdentityByIdFromEventsTable: vi.fn(),
}));

vi.mock("@langfuse/shared/src/server", () => ({
  checkObservationExists: mocks.checkObservationExists,
  getObservationIdentityByIdFromEventsTable:
    mocks.getObservationIdentityByIdFromEventsTable,
}));

const input = {
  projectId: "comment-project",
  objectId: "root-observation",
  objectType: "OBSERVATION" as const,
  content: "Review this observation",
  objectStartTime: new Date("2026-09-18T10:00:00.000Z"),
};
const v4Context = { session: { user: { v4BetaEnabled: true } } };

describe("comment reference validation", () => {
  beforeEach(() => {
    mocks.checkObservationExists.mockReset();
    mocks.getObservationIdentityByIdFromEventsTable.mockReset();
    mocks.checkObservationExists.mockResolvedValue(false);
  });

  it.each(["root-observation", "t-mirrored-trace"])(
    "accepts the v4 observation %s without a legacy observation row",
    async (objectId) => {
      mocks.getObservationIdentityByIdFromEventsTable.mockResolvedValue({
        id: objectId,
      });

      await expect(
        validateCommentReferenceObject({
          ctx: v4Context,
          input: { ...input, objectId },
        }),
      ).resolves.toEqual({});

      expect(
        mocks.getObservationIdentityByIdFromEventsTable,
      ).toHaveBeenCalledExactlyOnceWith({
        id: objectId,
        projectId: input.projectId,
        startTime: input.objectStartTime,
      });
      expect(mocks.checkObservationExists).not.toHaveBeenCalled();
    },
  );

  it("retries a stale start-time hint on the same v4 read path", async () => {
    mocks.getObservationIdentityByIdFromEventsTable
      .mockRejectedValueOnce(new LangfuseNotFoundError("Observation not found"))
      .mockResolvedValueOnce({ id: input.objectId });

    await expect(
      validateCommentReferenceObject({ ctx: v4Context, input }),
    ).resolves.toEqual({});

    expect(mocks.getObservationIdentityByIdFromEventsTable.mock.calls).toEqual([
      [
        {
          id: input.objectId,
          projectId: input.projectId,
          startTime: input.objectStartTime,
        },
      ],
      [{ id: input.objectId, projectId: input.projectId }],
    ]);
    expect(mocks.checkObservationExists).not.toHaveBeenCalled();
  });

  it("propagates a v4 lookup failure without retrying or changing read paths", async () => {
    const error = new Error("Lookup timed out");
    mocks.getObservationIdentityByIdFromEventsTable.mockRejectedValue(error);

    await expect(
      validateCommentReferenceObject({ ctx: v4Context, input }),
    ).rejects.toBe(error);

    expect(
      mocks.getObservationIdentityByIdFromEventsTable,
    ).toHaveBeenCalledTimes(1);
    expect(mocks.checkObservationExists).not.toHaveBeenCalled();
  });
});
