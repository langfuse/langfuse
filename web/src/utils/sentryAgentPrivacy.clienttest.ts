import { beforeEach, expect, it, vi } from "vitest";
const { getReplay, stop } = vi.hoisted(() => ({
  getReplay: vi.fn(),
  stop: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@sentry/nextjs", () => ({ getReplay }));
import { stopReplayForAgentNavigation } from "./sentryAgentPrivacy";
beforeEach(() => {
  getReplay.mockReset().mockReturnValue({ stop });
  stop.mockClear();
});
it("discards replay buffers before identity navigation without forcing a sampling decision", () => {
  stopReplayForAgentNavigation("/project/p/agents");
  expect(getReplay).not.toHaveBeenCalled();
  stopReplayForAgentNavigation("/project/p/agents?agent=private-agent");
  expect(stop).toHaveBeenCalledWith({ flush: false });
  getReplay.mockReturnValue(undefined);
  expect(() =>
    stopReplayForAgentNavigation("/project/p/agents?agent=private-agent"),
  ).not.toThrow();
});
